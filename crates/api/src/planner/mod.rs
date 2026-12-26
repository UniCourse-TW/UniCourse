//! Stateless, anonymous planning against one catalog snapshot.
use std::collections::HashSet;

use axum::{Json, extract::State, http::StatusCode};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tokio::sync::Semaphore;
use unicourse_catalog::{COMPARE_LIMIT, offerings_by_id};
use utoipa::ToSchema;

use crate::{ApiError, Body, ErrorBody, bad_request, database_error, error};

mod data;
mod solver;

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PlanRequest {
    /// Unique active NTHU/NYCU offering IDs in a single term.
    #[schema(min_items = 1, max_items = 50)]
    offering_ids: Vec<String>,
    /// Unique subset of offeringIds, always included.
    required_ids: Vec<String>,
    #[schema(minimum = 0, maximum = 60, multiple_of = 0.01)]
    min_credits: f64,
    #[schema(minimum = 0, maximum = 60, multiple_of = 0.01)]
    max_credits: f64,
    #[schema(max_items = 32)]
    unavailable: Vec<BlockedTime>,
    /// Prefer fewer days with a class starting before 09:00.
    avoid_early: bool,
    /// Minimum gap when switching schools or known campuses.
    #[schema(maximum = 240)]
    travel_minutes: u16,
}

/// Recurring weekly block in Asia/Taipei. Half-open interval in minutes from midnight.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BlockedTime {
    #[schema(minimum = 1, maximum = 7)]
    day: u8,
    #[schema(maximum = 1439)]
    start: u16,
    #[schema(minimum = 1, maximum = 1440)]
    end: u16,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlanResponse {
    candidates: Vec<Candidate>,
    /// At most five distinct schedules. Check uncertain before reporting feasibility.
    plans: Vec<SchedulePlan>,
    /// False means search was truncated. Neither optimality nor infeasibility is proven.
    complete: bool,
    examined: u32,
    /// A lower minimum attained under the remaining constraints, only after proving the original range infeasible.
    #[serde(skip_serializing_if = "Option::is_none")]
    suggested_min_credits: Option<f64>,
    reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    id: String,
    school: String,
    course_code: String,
    credits: Option<f64>,
    slots: Vec<TimeSlot>,
    /// Some weekly meeting times are unknown or unverified.
    uncertain: bool,
    /// A known weekly time has a conditional closure omitted from the export.
    partial_dates: bool,
    warnings: Vec<String>,
}

/// ISO day of week and [start, end) minutes since midnight in Asia/Taipei.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
struct TimeSlot {
    day: u8,
    start: u16,
    end: u16,
    campus: Option<String>,
    location: Option<String>,
    /// Academic weeks, starting at 1. Empty if no week restriction is known.
    weeks: Vec<u8>,
    /// Known local meeting dates (YYYY-MM-DD). Never extrapolate missing dates.
    dates: Vec<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
struct SchedulePlan {
    offering_ids: Vec<String>,
    credits: f64,
    score: i32,
    explanations: Vec<String>,
    /// Some time information is incomplete. This plan requires manual verification.
    uncertain: bool,
}

impl PlanRequest {
    fn validate(&self) -> Result<Vec<i64>, ApiError> {
        let invalid_id = || bad_request("請選擇 1 至 50 個不重複的班次。");
        if !(1..=COMPARE_LIMIT).contains(&self.offering_ids.len()) {
            return Err(invalid_id());
        }
        let mut seen = HashSet::new();
        let ids = self
            .offering_ids
            .iter()
            .map(|id| {
                let value = id.parse::<i64>().map_err(|_| invalid_id())?;
                if value <= 0 || value.to_string() != *id || !seen.insert(id) {
                    return Err(invalid_id());
                }
                Ok(value)
            })
            .collect::<Result<Vec<_>, _>>()?;
        if self.required_ids.iter().any(|id| !seen.remove(id)) {
            return Err(bad_request("必留班次必須在所選班次內且不重複。"));
        }
        if self.min_credits > self.max_credits
            || [self.min_credits, self.max_credits]
                .iter()
                .any(|&c| !(0.0..=60.0).contains(&c) || (c * 100.0).round() / 100.0 != c)
        {
            return Err(bad_request(
                "請輸入 0 至 60 學分，最多兩位小數，下限不得高於上限。",
            ));
        }
        if self.travel_minutes > 240 {
            return Err(bad_request("移動緩衝須在 0 至 240 分鐘之間。"));
        }
        if self.unavailable.len() > 32
            || self
                .unavailable
                .iter()
                .any(|b| !(1..=7).contains(&b.day) || b.start >= b.end || b.end > 1440)
        {
            return Err(bad_request("最多 32 個保留時段，請檢查星期與起訖時間。"));
        }
        Ok(ids)
    }
}

#[utoipa::path(post, operation_id = "planSchedules", path = "/api/planner",
    request_body = PlanRequest, responses(
        (status = 200, body = PlanResponse),
        (status = 400, body = ErrorBody),
        (status = 429, body = ErrorBody),
        (status = 500, body = ErrorBody)
    )
)]
pub(crate) async fn plan(
    State(pool): State<PgPool>,
    Body(request): Body<PlanRequest>,
) -> Result<Json<PlanResponse>, ApiError> {
    let ids = request.validate()?;
    // Briefly queue bursts before using the pool. Keep the permit in the blocking
    // job so a disconnected client cannot admit another concurrent search.
    static SOLVERS: Semaphore = Semaphore::const_new(2);
    let permit = tokio::time::timeout(std::time::Duration::from_secs(2), SOLVERS.acquire())
        .await
        .map_err(|_| error(StatusCode::TOO_MANY_REQUESTS, "排課忙碌中，請稍後重試。"))?
        .expect("the planner semaphore is never closed");
    let offerings = offerings_by_id(&pool, &ids).await.map_err(database_error)?;
    if offerings.len() != ids.len() || offerings.iter().any(|o| !o.active) {
        return Err(bad_request("有班次已下架或不存在，請重新整理候選清單。"));
    }
    if offerings
        .iter()
        .any(|o| !matches!(o.school.as_str(), "nthu" | "nycu") || o.term != offerings[0].term)
    {
        return Err(bad_request("請只選擇同一學期的清大與陽明交大班次。"));
    }

    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        solver::solve(&request, offerings.iter().map(data::normalize).collect())
    })
    .await
    .map(Json)
    .map_err(|_| error(StatusCode::INTERNAL_SERVER_ERROR, "排課暫時無法使用。"))
}

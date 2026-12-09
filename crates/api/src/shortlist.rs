//! The personal shortlist of offerings (`/api/me/saved`) and the public comparison of any offerings
//! (`/api/compare`). See docs/shortlist.md.

use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{PathRejection, QueryRejection},
    },
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use unicourse_catalog::{self as catalog, COMPARE_LIMIT, Comparison};
use utoipa::ToSchema;

use crate::{
    ApiError, AppState, Body, ErrorBody, ErrorCode, auth::CurrentUser, bad_request, coded_error,
    database_error, error, invalid_query, query,
};

/// Offerings one account may keep.
pub(crate) const SAVED_LIMIT: i64 = COMPARE_LIMIT as i64;

#[derive(Debug, FromRow, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedOffering {
    offering_id: String,
    saved_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedList {
    /// Newest first.
    items: Vec<SavedOffering>,
    /// Most offerings the account may keep.
    limit: i64,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedImport {
    /// Offerings newly added by this request.
    added: i64,
    /// Requested IDs that name no offering.
    unknown: i64,
    /// Requested offerings left out because the list was full.
    over_limit: i64,
    #[serde(flatten)]
    list: SavedList,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SavedImportInput {
    /// Up to 50 offering IDs, e.g. a list kept in the browser before signing in; oldest first.
    offering_ids: Vec<String>,
}

#[derive(Deserialize)]
pub(crate) struct CompareQuery {
    ids: String,
}

fn offering_id(raw: &str) -> Option<i64> {
    if raw.is_empty() || raw.len() > 18 || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    raw.parse().ok()
}

/// 1–50 comma-separated decimal offering IDs.
fn parse_ids(raw: &str) -> Result<Vec<i64>, ApiError> {
    let invalid = || invalid_query("Expected 1–50 comma-separated offering IDs");
    let ids = raw
        .split(',')
        .map(|part| offering_id(part.trim()).ok_or_else(invalid))
        .collect::<Result<Vec<_>, _>>()?;
    if ids.is_empty() || ids.len() > COMPARE_LIMIT {
        return Err(invalid());
    }
    Ok(ids)
}

#[utoipa::path(get, operation_id = "compareOfferings", path = "/api/compare", params(
    ("ids" = String, Query, description = "1–50 comma-separated offering IDs, in display order")
), responses(
    (status = 200, description = "Known offerings in request order (deduplicated; unknown IDs omitted), each with its cross-term course summary, site ratings and indexed posts, plus the notes on what makes the numbers incomparable", body = Comparison),
    (status = 400, body = ErrorBody),
    (status = 500, body = ErrorBody)
))]
pub(crate) async fn compare(
    State(state): State<AppState>,
    filters: Result<Query<CompareQuery>, QueryRejection>,
) -> Result<Json<Comparison>, ApiError> {
    let ids = parse_ids(&query(filters)?.ids)?;
    catalog::compare(&state.pool, &ids)
        .await
        .map(Json)
        .map_err(database_error)
}

async fn list(state: &AppState, user_id: i64) -> Result<SavedList, ApiError> {
    let items = sqlx::query_as(
        "SELECT offering_id::text AS offering_id, unicourse_iso_precise(created_at) AS saved_at
         FROM saved_offerings WHERE user_id = $1
         ORDER BY created_at DESC, offering_id DESC",
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    Ok(SavedList {
        items,
        limit: SAVED_LIMIT,
    })
}

#[utoipa::path(get, operation_id = "listSaved", path = "/api/me/saved", responses(
    (status = 200, description = "The signed-in user's saved offerings, newest first", body = SavedList),
    (status = 401, body = ErrorBody),
    (status = 500, body = ErrorBody)
), security(("session" = [])))]
pub(crate) async fn mine(
    State(state): State<AppState>,
    CurrentUser(me): CurrentUser,
) -> Result<Json<SavedList>, ApiError> {
    list(&state, me.id).await.map(Json)
}

fn path_id(segment: Result<Path<String>, PathRejection>) -> Result<i64, ApiError> {
    let not_found = || error(StatusCode::NOT_FOUND, "Offering not found");
    let Path(raw) = segment.map_err(|_| not_found())?;
    offering_id(&raw).ok_or_else(not_found)
}

fn full() -> ApiError {
    coded_error(
        StatusCode::CONFLICT,
        ErrorCode::ShortlistFull,
        "The shortlist holds at most 50 offerings",
    )
}

#[utoipa::path(put, operation_id = "saveOffering", path = "/api/me/saved/{offeringId}", params(
    ("offeringId" = String, Path, description = "Offering ID")
), responses(
    (status = 200, description = "Saved (unchanged when it already was)", body = SavedOffering),
    (status = 401, body = ErrorBody),
    (status = 404, description = "Unknown offering", body = ErrorBody),
    (status = 409, description = "The list already holds 50 offerings (shortlist_full)", body = ErrorBody),
    (status = 500, body = ErrorBody)
), security(("session" = [])))]
pub(crate) async fn save(
    State(state): State<AppState>,
    CurrentUser(me): CurrentUser,
    segment: Result<Path<String>, PathRejection>,
) -> Result<Json<SavedOffering>, ApiError> {
    let id = path_id(segment)?;
    let mut transaction = state.pool.begin().await.map_err(database_error)?;
    // One account's saves are serialised on its user row, so the limit holds under concurrent requests.
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE")
        .bind(me.id)
        .execute(&mut *transaction)
        .await
        .map_err(database_error)?;
    let existing: Option<SavedOffering> = sqlx::query_as(
        "SELECT offering_id::text AS offering_id, unicourse_iso_precise(created_at) AS saved_at
         FROM saved_offerings WHERE user_id = $1 AND offering_id = $2",
    )
    .bind(me.id)
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(database_error)?;
    if let Some(existing) = existing {
        return Ok(Json(existing));
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM saved_offerings WHERE user_id = $1")
        .bind(me.id)
        .fetch_one(&mut *transaction)
        .await
        .map_err(database_error)?;
    if count >= SAVED_LIMIT {
        return Err(full());
    }
    let saved: Option<SavedOffering> = sqlx::query_as(
        "INSERT INTO saved_offerings (user_id, offering_id)
         SELECT $1, id FROM offerings WHERE id = $2
         RETURNING offering_id::text AS offering_id, unicourse_iso_precise(created_at) AS saved_at",
    )
    .bind(me.id)
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(database_error)?;
    let saved = saved.ok_or_else(|| error(StatusCode::NOT_FOUND, "Offering not found"))?;
    transaction.commit().await.map_err(database_error)?;
    Ok(Json(saved))
}

#[utoipa::path(delete, operation_id = "unsaveOffering", path = "/api/me/saved/{offeringId}", params(
    ("offeringId" = String, Path, description = "Offering ID")
), responses(
    (status = 204, description = "Removed (also when it was not saved)"),
    (status = 401, body = ErrorBody),
    (status = 404, description = "Not an offering ID", body = ErrorBody),
    (status = 500, body = ErrorBody)
), security(("session" = [])))]
pub(crate) async fn unsave(
    State(state): State<AppState>,
    CurrentUser(me): CurrentUser,
    segment: Result<Path<String>, PathRejection>,
) -> Result<StatusCode, ApiError> {
    let id = path_id(segment)?;
    sqlx::query("DELETE FROM saved_offerings WHERE user_id = $1 AND offering_id = $2")
        .bind(me.id)
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(database_error)?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post, operation_id = "importSaved", path = "/api/me/saved", request_body = SavedImportInput, responses(
    (status = 200, description = "Known offerings merged into the list, oldest first, until it is full; already saved ones are kept as they were", body = SavedImport),
    (status = 400, body = ErrorBody),
    (status = 401, body = ErrorBody),
    (status = 500, body = ErrorBody)
), security(("session" = [])))]
pub(crate) async fn import(
    State(state): State<AppState>,
    CurrentUser(me): CurrentUser,
    Body(input): Body<SavedImportInput>,
) -> Result<Json<SavedImport>, ApiError> {
    let invalid = || bad_request("Expected at most 50 offering IDs");
    if input.offering_ids.len() > COMPARE_LIMIT {
        return Err(invalid());
    }
    let mut ids = Vec::new();
    let mut unknown = 0;
    for raw in &input.offering_ids {
        match offering_id(raw) {
            Some(id) if !ids.contains(&id) => ids.push(id),
            Some(_) => {}
            None => unknown += 1,
        }
    }
    let mut transaction = state.pool.begin().await.map_err(database_error)?;
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE")
        .bind(me.id)
        .execute(&mut *transaction)
        .await
        .map_err(database_error)?;
    let known: Vec<i64> = sqlx::query_scalar(
        "SELECT requested.id FROM unnest($1::bigint[]) WITH ORDINALITY AS requested(id, position)
         JOIN offerings ON offerings.id = requested.id
         WHERE NOT EXISTS (
             SELECT 1 FROM saved_offerings WHERE user_id = $2 AND offering_id = requested.id
         )
         ORDER BY requested.position",
    )
    .bind(&ids)
    .bind(me.id)
    .fetch_all(&mut *transaction)
    .await
    .map_err(database_error)?;
    let already: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM saved_offerings WHERE user_id = $1 AND offering_id = ANY($2)",
    )
    .bind(me.id)
    .bind(&ids)
    .fetch_one(&mut *transaction)
    .await
    .map_err(database_error)?;
    unknown += ids.len() as i64 - known.len() as i64 - already;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM saved_offerings WHERE user_id = $1")
        .bind(me.id)
        .fetch_one(&mut *transaction)
        .await
        .map_err(database_error)?;
    let room = (SAVED_LIMIT - count).max(0) as usize;
    let added: Vec<i64> = known.iter().copied().take(room).collect();
    // Oldest first, so the list keeps the browser's order once it is shown newest first.
    for (offset, id) in added.iter().enumerate() {
        sqlx::query(
            "INSERT INTO saved_offerings (user_id, offering_id, created_at)
             VALUES ($1, $2, now() + make_interval(secs => $3))
             ON CONFLICT DO NOTHING",
        )
        .bind(me.id)
        .bind(id)
        .bind(offset as f64 * 0.001)
        .execute(&mut *transaction)
        .await
        .map_err(database_error)?;
    }
    transaction.commit().await.map_err(database_error)?;
    Ok(Json(SavedImport {
        added: added.len() as i64,
        unknown,
        over_limit: (known.len() - added.len()) as i64,
        list: list(&state, me.id).await?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_bounded_decimal_lists() {
        assert_eq!(parse_ids("3, 1,2").unwrap(), [3, 1, 2]);
        for bad in ["", "1,", "a", "-1", "1.5", "1e3", "１"] {
            assert!(parse_ids(bad).is_err(), "{bad:?}");
        }
        let many = (1..=51)
            .map(|id| id.to_string())
            .collect::<Vec<_>>()
            .join(",");
        assert!(parse_ids(&many).is_err());
        assert_eq!(offering_id("0012"), Some(12));
        assert_eq!(offering_id("9999999999999999999"), None);
    }
}

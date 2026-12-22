//! Bounded top-five search over validated, same-term shortlisted offerings.
//! See docs/planner-solver.md for the ordering and completeness guarantees.

use std::cmp::Reverse;

use super::{Candidate, PlanRequest, PlanResponse, SchedulePlan, TimeSlot};

#[cfg(test)]
mod tests;

const LIMIT: usize = 5;
const MAX_NODES: u32 = 250_000;

// The shortlist limit lets us use one bit per offering throughout the search.
const _: () = assert!(unicourse_catalog::COMPARE_LIMIT <= u64::BITS as usize);

fn units(credits: f64) -> u32 {
    // Both the request and the catalog have at most two decimal places.
    (credits * 100.0).round() as u32
}

#[derive(Clone, Copy)]
enum Conflict {
    SameCourse,
    Overlap,
    Travel(u16),
}

impl Conflict {
    fn explain(self, travel: u16) -> String {
        match self {
            Self::SameCourse => "同校同課號只能選一班，請改選其中一班".into(),
            Self::Overlap => "上課時間重疊，請改選其他時段".into(),
            Self::Travel(gap) => format!(
                "跨校或跨校區只隔 {gap} 分鐘，未達設定的 {travel} 分鐘，請換班或縮短移動緩衝"
            ),
        }
    }
}

fn conflict(a: &TimeSlot, b: &TimeSlot, cross_school: bool, travel: u16) -> Option<Conflict> {
    if a.day != b.day {
        return None;
    }
    let (first, last) = if a.start <= b.start { (a, b) } else { (b, a) };
    let different_campus = matches!((&a.campus, &b.campus), (Some(x), Some(y)) if x != y);
    let issue = if first.end > last.start {
        Conflict::Overlap
    } else if (cross_school || different_campus) && last.start - first.end < travel {
        Conflict::Travel(last.start - first.end)
    } else {
        return None;
    };
    // A week number is local to its school. Without both calendars we must
    // conservatively allow for two schools' week numbers to start out of sync.
    let share_day = if !a.dates.is_empty() && !b.dates.is_empty() {
        a.dates.iter().any(|d| b.dates.contains(d))
    } else {
        cross_school
            || a.weeks.is_empty()
            || b.weeks.is_empty()
            || a.weeks.iter().any(|w| b.weeks.contains(w))
    };
    share_day.then_some(issue)
}

fn incompatible(a: &Candidate, b: &Candidate, travel: u16) -> Option<Conflict> {
    if a.school == b.school && a.course_code == b.course_code {
        return Some(Conflict::SameCourse);
    }
    a.slots.iter().find_map(|x| {
        b.slots
            .iter()
            .find_map(|y| conflict(x, y, a.school != b.school, travel))
    })
}

fn label(c: &Candidate) -> String {
    let school = if c.school == "nthu" {
        "清大"
    } else {
        "陽明交大"
    };
    format!("{school} {}（ID {}）", c.course_code, c.id)
}

fn excluded(c: &Candidate, request: &PlanRequest) -> Option<String> {
    if c.credits.is_none() {
        return Some("學分未公布，無法核對學分範圍，請改選已公布學分的班次".into());
    }
    for (i, slot) in c.slots.iter().enumerate() {
        if request
            .unavailable
            .iter()
            .any(|b| b.day == slot.day && b.start < slot.end && slot.start < b.end)
        {
            let weekday = ["一", "二", "三", "四", "五", "六", "日"][slot.day as usize - 1];
            return Some(format!(
                "與週{weekday}不可上課時段重疊，請調整保留時段或換班"
            ));
        }
        if let Some(issue) = c.slots[..i]
            .iter()
            .find_map(|other| conflict(slot, other, false, request.travel_minutes))
        {
            return Some(issue.explain(request.travel_minutes));
        }
    }
    None
}

// Ordering is ascending. The bit mask breaks ties independently of input order.
type Rank = (bool, i32, Reverse<u32>, u64);

#[derive(Clone, Copy, Default)]
struct Selection {
    mask: u64,
    credits: u32,
    days: u8,
    early_days: u8,
    uncertain: bool,
}

impl Selection {
    fn single(index: usize, c: &Candidate, avoid_early: bool) -> Self {
        let mut item = Self {
            mask: 1 << index,
            credits: units(c.credits.expect("filtered unpublished credits")),
            uncertain: c.uncertain || c.slots.is_empty(),
            ..Self::default()
        };
        for slot in &c.slots {
            let day = 1 << (slot.day - 1);
            item.days |= day;
            if avoid_early && slot.start < 9 * 60 {
                item.early_days |= day;
            }
        }
        item
    }

    fn with(self, other: Self) -> Self {
        Self {
            mask: self.mask | other.mask,
            credits: self.credits + other.credits,
            days: self.days | other.days,
            early_days: self.early_days | other.early_days,
            uncertain: self.uncertain || other.uncertain,
        }
    }

    fn rank(self) -> Rank {
        let penalty = 2 * self.days.count_ones() + 10 * self.early_days.count_ones();
        (
            self.uncertain,
            penalty as i32,
            Reverse(self.credits),
            self.mask,
        )
    }

    fn plan(self, ordered: &[&Candidate], request: &PlanRequest) -> SchedulePlan {
        let days = self.days.count_ones();
        let early = self.early_days.count_ones();
        let mut explanations = vec![
            format!(
                "以 100 分起算，已知時段分布在一週中的 {days} 天，每天扣 2 分，共扣 {} 分。",
                days * 2
            ),
            if request.avoid_early {
                format!(
                    "其中 {early} 天在 09:00 前開始上課，每天扣 10 分，共扣 {} 分。",
                    early * 10
                )
            } else {
                "未設定避開早八，早課不扣分。".into()
            },
        ];
        if self.uncertain {
            explanations.push(
                "僅按已知時段計分，仍可能衝堂或來不及移動，排序在時間已確認的方案之後。".into(),
            );
        }
        SchedulePlan {
            offering_ids: ordered
                .iter()
                .enumerate()
                .filter(|(i, _)| self.mask & (1 << i) != 0)
                .map(|(_, c)| c.id.clone())
                .collect(),
            credits: self.credits as f64 / 100.0,
            score: 100 - self.rank().1,
            explanations,
            uncertain: self.uncertain,
        }
    }
}

struct Search {
    items: Vec<Selection>,
    conflicts: Vec<u64>,
    min: u32,
    max: u32,
    best: Vec<Selection>,
    examined: u32,
}

impl Search {
    /// Give one attainable relaxation, not necessarily the smallest change.
    /// Called only after a complete search proved this credit range impossible.
    fn credit_hint(&self, mut selected: Selection, mut remaining: u64) -> (String, Option<f64>) {
        while remaining != 0 {
            let i = remaining.trailing_zeros() as usize;
            remaining &= remaining - 1;
            let child = selected.with(self.items[i]);
            if child.credits <= self.max {
                selected = child;
                remaining &= !self.conflicts[i];
            }
        }
        if selected.mask != 0 {
            let credits = selected.credits as f64 / 100.0;
            (
                format!("試把學分下限降到 {credits}，就有組合符合其餘已知限制。"),
                Some(credits),
            )
        } else if let Some(min) = self.items.iter().map(|s| s.credits).min() {
            (
                format!(
                    "可選班次最少也有 {} 學分，請提高學分上限或另加低學分班次。",
                    min as f64 / 100.0
                ),
                None,
            )
        } else {
            ("沒有可選班次，請調整保留時段或加入其他班次。".into(), None)
        }
    }

    /// Children append one of the remaining, strictly later offerings.
    /// Every subset therefore has exactly one path. False means budget exhausted.
    fn visit(&mut self, selected: Selection, mut remaining: u64) -> bool {
        if self.examined == MAX_NODES {
            return false;
        }
        self.examined += 1;
        if selected.mask != 0 && selected.credits >= self.min {
            let rank = selected.rank();
            let position = self.best.partition_point(|s| s.rank() < rank);
            if position < LIMIT {
                self.best.insert(position, selected);
                self.best.truncate(LIMIT);
            }
        }
        // Adding classes cannot improve certainty, reduce penalties, or
        // decrease the mask. Even granting the maximum credits may not help.
        let optimistic = Selection {
            credits: self.max,
            ..selected
        };
        if self.best.len() == LIMIT && optimistic.rank() >= self.best[LIMIT - 1].rank() {
            return true;
        }
        if selected.credits < self.min {
            let mut potential = selected.credits;
            let mut bits = remaining;
            while bits != 0 && potential < self.min {
                potential += self.items[bits.trailing_zeros() as usize].credits;
                bits &= bits - 1;
            }
            if potential < self.min {
                return true;
            }
        }
        while remaining != 0 {
            let i = remaining.trailing_zeros() as usize;
            remaining &= remaining - 1;
            let child = selected.with(self.items[i]);
            if child.credits <= self.max && !self.visit(child, remaining & !self.conflicts[i]) {
                return false;
            }
        }
        true
    }
}

pub(super) fn solve(request: &PlanRequest, candidates: Vec<Candidate>) -> PlanResponse {
    let mut response = PlanResponse {
        candidates,
        plans: vec![],
        complete: true,
        examined: 0,
        reasons: vec![],
        suggested_min_credits: None,
    };
    let mut ordered = vec![];
    let mut excluded_example = None;
    let required = |c: &Candidate| request.required_ids.contains(&c.id);
    for c in &mut response.candidates {
        if let Some(reason) = excluded(c, request) {
            c.warnings.push(format!("未列入排課。{reason}。"));
            if required(c) {
                response
                    .reasons
                    .push(format!("必留的{}，{reason}。", label(c)));
            } else {
                excluded_example.get_or_insert_with(|| format!("{}，{reason}。", label(c)));
            }
        } else {
            ordered.push(&*c);
        }
    }
    if !response.reasons.is_empty() {
        return response;
    }

    // Give confirmed, later-starting classes priority even in partial results.
    ordered.sort_by_key(|c| {
        (
            c.uncertain || c.slots.is_empty(),
            request.avoid_early && c.slots.iter().any(|s| s.start < 9 * 60),
            Reverse(units(c.credits.unwrap())),
            &c.id,
        )
    });
    let mut search = Search {
        items: vec![],
        conflicts: vec![0; ordered.len()],
        min: units(request.min_credits),
        max: units(request.max_credits),
        best: Vec::with_capacity(LIMIT + 1),
        examined: 0,
    };
    let mut pinned = Selection::default();
    let mut optional = 0;
    let mut conflict_example = None;
    for (i, c) in ordered.iter().enumerate() {
        let item = Selection::single(i, c, request.avoid_early);
        search.items.push(item);
        if required(c) {
            pinned = pinned.with(item);
        } else {
            optional |= item.mask;
        }
        for (j, other) in ordered[..i].iter().enumerate() {
            if let Some(issue) = incompatible(c, other, request.travel_minutes) {
                let detail = || {
                    format!(
                        "{}與{}，{}。",
                        label(c),
                        label(other),
                        issue.explain(request.travel_minutes)
                    )
                };
                if required(c) && required(other) {
                    response.reasons.push(format!("必留班次衝突。{}", detail()));
                    return response;
                }
                conflict_example.get_or_insert_with(detail);
                search.conflicts[i] |= 1 << j;
                search.conflicts[j] |= item.mask;
            }
        }
    }
    if pinned.credits > search.max {
        response.reasons.push(format!(
            "必留班次共 {} 學分，請提高學分上限或取消部分必留。",
            pinned.credits as f64 / 100.0
        ));
        return response;
    }
    for (i, conflicts) in search.conflicts.iter().enumerate() {
        if pinned.mask & (1 << i) != 0 {
            optional &= !conflicts;
        }
    }

    response.complete = search.visit(pinned, optional);
    response.examined = search.examined;
    if !response.complete {
        response.reasons.push(format!("已達 {MAX_NODES} 個搜尋節點上限，尚未完成搜尋。無法保證最佳結果或判定無解，請減少候選班次或指定更多必留班次。"));
    } else if search.best.is_empty() {
        response.reasons.extend(excluded_example);
        response
            .reasons
            .extend(conflict_example.map(|example| format!("例如，{example}")));
        let (hint, minimum) = search.credit_hint(pinned, optional);
        response.suggested_min_credits = minimum;
        response.reasons.push(hint);
    }
    response.plans = search
        .best
        .into_iter()
        .map(|s| s.plan(&ordered, request))
        .collect();
    response
}

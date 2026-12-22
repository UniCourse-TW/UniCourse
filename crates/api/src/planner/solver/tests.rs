use std::{collections::BTreeSet, time::Instant};

use super::super::{BlockedTime, Candidate, PlanRequest, SchedulePlan, TimeSlot};
use super::solve;

fn slot(day: u8, start: u16) -> TimeSlot {
    TimeSlot {
        day,
        start,
        end: start + 50,
        campus: None,
        location: None,
        weeks: vec![],
        dates: vec![],
    }
}

fn class(id: usize, school: &str, day: u8, start: u16) -> Candidate {
    Candidate {
        id: id.to_string(),
        school: school.into(),
        course_code: format!("CS{id}"),
        credits: Some(3.0),
        slots: vec![slot(day, start)],
        uncertain: false,
        partial_dates: false,
        warnings: vec![],
    }
}

fn request(classes: &[Candidate], min: f64, max: f64) -> PlanRequest {
    PlanRequest {
        offering_ids: classes.iter().map(|c| c.id.clone()).collect(),
        required_ids: vec![],
        min_credits: min,
        max_credits: max,
        avoid_early: true,
        travel_minutes: 30,
        unavailable: vec![],
    }
}

#[test]
fn next_hundredth_finds_a_half_credit_plan_beyond_the_first_five() {
    // Five one-day sections outrank the two-day alternative. All overlap on Monday.
    let mut classes: Vec<_> = (1..=6).map(|id| class(id, "nthu", 1, 610)).collect();
    classes[5].slots.push(slot(2, 610));
    classes[5].credits = Some(3.5);
    let mut query = request(&classes, 0.0, 4.0);
    let first = solve(&query, classes.clone());
    assert_eq!(first.plans.len(), 5);
    assert!(first.plans.iter().all(|plan| plan.credits == 3.0));

    query.min_credits = 3.01;
    let higher = solve(&query, classes);
    assert_eq!(higher.plans.len(), 1);
    assert_eq!(higher.plans[0].credits, 3.5);
}

#[test]
fn dual_school_week() {
    let mut classes = vec![
        class(1, "nthu", 1, 550),
        class(2, "nthu", 1, 610),
        class(3, "nycu", 1, 720),
        class(4, "nycu", 2, 560),
        class(5, "nthu", 3, 610),
        class(6, "nthu", 4, 790),
        class(7, "nycu", 4, 920),
        class(8, "nthu", 2, 480),  // early
        class(9, "nthu", 5, 550),  // Friday
        class(10, "nycu", 3, 800), // Wednesday afternoon
        class(11, "nycu", 1, 610), // too close to #1
        class(12, "nycu", 2, 620), // second section of #4
    ];
    classes[11].course_code = "CS4".into();
    let mut q = request(&classes, 18.0, 21.0);
    q.required_ids.push("1".into());
    q.unavailable = vec![
        BlockedTime {
            day: 5,
            start: 0,
            end: 1440,
        },
        BlockedTime {
            day: 3,
            start: 720,
            end: 1440,
        },
    ];
    let start = Instant::now();
    let result = solve(&q, classes.clone());
    eprintln!(
        "dual_school_week: {} candidates, {} nodes in {:?}",
        classes.len(),
        result.examined,
        start.elapsed()
    );
    assert!(result.complete);
    assert_eq!(result.plans.len(), 5);
    assert_eq!(result.plans[0].credits, 18.0); // Three weekdays beat four.
    assert_eq!(result.plans[0].score, 94);
    assert!(result.plans.iter().any(|p| p.credits == 21.0));
    for plan in &result.plans {
        let has = |id: &str| plan.offering_ids.iter().any(|x| x == id);
        assert!(has("1") && !(has("4") && has("12")));
        assert!(!has("8") && !has("9") && !has("10") && !has("11"));
        assert!(!plan.uncertain && (18.0..=21.0).contains(&plan.credits));
    }
    assert_eq!(summarize(&result.plans), brute_force(&q, &classes));
    classes.reverse();
    assert_eq!(
        summarize(&result.plans),
        summarize(&solve(&q, classes).plans)
    );
}

#[test]
fn overlap_travel_and_consecutive_boundaries() {
    let mut classes = vec![class(1, "nthu", 1, 550), class(2, "nycu", 1, 629)];
    let mut q = request(&classes, 0.0, 6.0);
    q.required_ids = q.offering_ids.clone();
    let fail = solve(&q, classes.clone());
    assert!(fail.complete && fail.plans.is_empty() && fail.reasons[0].contains("30 分鐘"));
    classes[1].slots = vec![slot(1, 630)];
    assert_eq!(solve(&q, classes.clone()).plans.len(), 1);
    classes[1].slots = vec![slot(1, 600)];
    classes[1].school = "nthu".into();
    assert_eq!(solve(&q, classes.clone()).plans.len(), 1);
    classes[0].slots[0].campus = Some("校本部".into());
    classes[1].slots[0].campus = Some("南大".into());
    assert!(solve(&q, classes.clone()).plans.is_empty());
    q.travel_minutes = 0;
    assert_eq!(solve(&q, classes.clone()).plans.len(), 1);
    classes[1].slots[0].start = 599;
    assert!(solve(&q, classes.clone()).reasons[0].contains("重疊"));
    classes[1].slots[0].day = 2;
    classes[1].course_code = "CS1".into();
    assert!(solve(&q, classes).reasons[0].contains("同課號"));
}

#[test]
fn a_week_number_is_local_to_a_school() {
    let mut classes = vec![class(1, "nthu", 1, 550), class(2, "nthu", 1, 550)];
    let q = request(&classes, 6.0, 6.0);
    classes[0].slots[0].weeks = vec![1, 3];
    classes[1].slots[0].weeks = vec![2, 4];
    assert_eq!(solve(&q, classes.clone()).plans.len(), 1);
    classes[1].school = "nycu".into();
    classes[0].slots[0].dates = vec!["2026-09-07".into(), "2026-09-21".into()];
    assert!(solve(&q, classes.clone()).plans.is_empty());
    classes[1].slots[0].dates = vec!["2026-09-07".into()];
    assert!(solve(&q, classes.clone()).plans.is_empty());
    classes[1].slots[0].dates = vec!["2026-09-14".into()];
    assert_eq!(solve(&q, classes).plans.len(), 1);
}

#[test]
fn incomplete_times_keep_known_constraints_and_never_outrank_confirmed() {
    let mut classes = vec![class(1, "nthu", 1, 480), class(2, "nycu", 1, 600)];
    classes[1].uncertain = true;
    classes[1].slots.push(slot(1, 900));
    let mut q = request(&classes, 3.0, 3.0);
    let result = solve(&q, classes.clone());
    assert_eq!(result.plans[0].score, 88);
    assert!(!result.plans[0].uncertain);
    assert!(result.plans[1].uncertain);
    assert_eq!(result.plans[1].score, 98);
    q.required_ids.push("2".into());
    q.unavailable.push(BlockedTime {
        day: 1,
        start: 650,
        end: 900,
    });
    assert_eq!(solve(&q, classes.clone()).plans.len(), 1);
    q.unavailable[0].end = 901;
    assert!(solve(&q, classes.clone()).reasons[0].contains("不可上課"));
    classes[1].slots.clear();
    assert!(solve(&q, classes).plans[0].uncertain);
}

#[test]
fn infeasibility_hints_give_attainable_credit_changes() {
    let classes = vec![class(1, "nthu", 1, 480), class(2, "nycu", 1, 540)];
    let mut q = request(&classes, 6.0, 6.0);
    q.required_ids.push("1".into());
    let result = solve(&q, classes.clone());
    assert!(result.complete && result.plans.is_empty());
    assert!(result.reasons.iter().any(|r| r.contains("只隔 10 分鐘")));
    assert!(result.reasons.iter().any(|r| r.contains("下限降到 3")));
    assert_eq!(result.suggested_min_credits, Some(3.0));
    q.min_credits = result.suggested_min_credits.unwrap();
    let retried = solve(&q, classes.clone());
    assert_eq!(retried.plans.len(), 1);
    assert_eq!(retried.suggested_min_credits, None);

    let q = request(&classes, 0.0, 2.0);
    assert!(
        solve(&q, classes)
            .reasons
            .iter()
            .any(|r| r.contains("最少也有 3 學分"))
    );
}

#[test]
fn credits_are_exact_and_unpublished_is_not_zero() {
    let mut classes = vec![class(1, "nthu", 1, 480), class(2, "nycu", 2, 600)];
    classes[0].credits = Some(0.1);
    classes[1].credits = Some(0.2);
    let mut q = request(&classes, 0.3, 0.3);
    let result = solve(&q, classes.clone());
    assert_eq!(result.plans[0].credits, 0.3);
    q.required_ids = q.offering_ids.clone();
    q.min_credits = 0.0;
    q.max_credits = 0.29;
    assert!(solve(&q, classes.clone()).reasons[0].contains("上限"));
    classes[0].credits = None;
    assert!(solve(&q, classes.clone()).reasons[0].contains("學分未公布"));
    q.required_ids.clear();
    classes[1].credits = Some(0.0);
    let result = solve(&q, classes);
    assert_eq!(result.plans.len(), 1);
    assert_eq!(result.plans[0].offering_ids, ["2"]);
    assert!(!result.candidates[0].warnings.is_empty());
}

#[test]
fn bounded_search_never_claims_optimality_or_infeasibility_after_cutoff() {
    let mut classes: Vec<_> = (1..=50)
        .map(|i| class(i, "nycu", 1, 10 * i as u16 + 550))
        .collect();
    for c in &mut classes {
        c.slots[0].end = c.slots[0].start + 10;
        c.credits = Some(1.0);
    }
    for (min, max, count) in [(18.0, 21.5, 5), (20.5, 20.5, 0)] {
        let q = request(&classes, min, max);
        let start = Instant::now();
        let result = solve(&q, classes.clone());
        eprintln!(
            "bounded: {} candidates, {} plans, {} nodes in {:?}",
            classes.len(),
            result.plans.len(),
            result.examined,
            start.elapsed()
        );
        assert_eq!(result.examined, 250_000);
        assert!(!result.complete && result.reasons[0].contains("尚未完成"));
        assert_eq!(result.plans.len(), count);
    }
}

type Summary = (Vec<String>, bool, i32, f64);

fn summarize(plans: &[SchedulePlan]) -> Vec<Summary> {
    plans
        .iter()
        .map(|p| {
            let mut ids = p.offering_ids.clone();
            ids.sort();
            (ids, p.uncertain, p.score, p.credits)
        })
        .collect()
}

// Independent reference for weekly classes with whole or half credits.
// Enumerate all subsets, flatten all meetings, and sort the full feasible
// set. The oracle does not use solver masks, conflict tests or scoring code.
fn brute_force(q: &PlanRequest, classes: &[Candidate]) -> Vec<Summary> {
    let mut feasible = vec![];
    'subset: for mask in 1..(1usize << classes.len()) {
        let chosen: Vec<_> = classes
            .iter()
            .enumerate()
            .filter(|(i, _)| mask & (1 << i) != 0)
            .map(|(_, c)| c)
            .collect();
        let mut ids: Vec<_> = chosen.iter().map(|c| c.id.clone()).collect();
        if q.required_ids.iter().any(|id| !ids.contains(id)) {
            continue;
        }
        let Some(credits) = chosen.iter().map(|c| c.credits).sum::<Option<f64>>() else {
            continue;
        };
        if !(q.min_credits..=q.max_credits).contains(&credits) {
            continue;
        }
        let mut courses = BTreeSet::new();
        let mut days = BTreeSet::new();
        let mut early = BTreeSet::new();
        let mut meetings: Vec<(&str, &TimeSlot)> = vec![];
        let mut tie_break = vec![];
        for c in &chosen {
            if !courses.insert((&c.school, &c.course_code)) {
                continue 'subset;
            }
            let mut starts_early = false;
            for s in &c.slots {
                if q.unavailable
                    .iter()
                    .any(|b| b.day == s.day && b.start.max(s.start) < b.end.min(s.end))
                {
                    continue 'subset;
                }
                for (school, other) in &meetings {
                    if s.day != other.day {
                        continue;
                    }
                    let mut gap = 0;
                    if *school != c.school
                        || s.campus
                            .as_ref()
                            .zip(other.campus.as_ref())
                            .is_some_and(|(a, b)| a != b)
                    {
                        gap = q.travel_minutes;
                    }
                    if s.start < other.end + gap && other.start < s.end + gap {
                        continue 'subset;
                    }
                }
                meetings.push((&c.school, s));
                days.insert(s.day);
                if q.avoid_early && s.start < 540 {
                    early.insert(s.day);
                    starts_early = true;
                }
            }
            tie_break.push((
                c.uncertain,
                starts_early,
                -(2.0 * c.credits.unwrap()) as i32,
                &c.id,
            ));
        }
        // Compare the least-preferred class first, then the next-least, etc.
        tie_break.sort_by(|a, b| b.cmp(a));
        ids.sort();
        let penalty = (days.len() * 2 + early.len() * 10) as i32;
        let uncertain = chosen.iter().any(|c| c.uncertain);
        let key = (uncertain, penalty, -(credits * 2.0) as i32, tie_break);
        feasible.push((key, (ids, uncertain, 100 - penalty, credits)));
    }
    feasible.sort_by(|a, b| a.0.cmp(&b.0));
    feasible.into_iter().take(5).map(|(_, p)| p).collect()
}

#[test]
fn compare_top_five_with_exhaustive_subsets() {
    let mut seed = 143u32;
    let mut pick = |n| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 8) % n
    };
    let start = Instant::now();
    let mut total = 0;
    let mut nodes = 0;
    let mut solved = 0;
    for case in 0..512 {
        let n = 1 + case % 10;
        let mut classes = vec![];
        for id in 1..=n {
            let school = if pick(2) == 0 { "nthu" } else { "nycu" };
            let mut c = class(id, school, 1 + pick(5) as u8, 480 + 60 * pick(6) as u16);
            c.course_code = format!("CS{}", pick(6));
            c.credits = (pick(12) != 0).then(|| pick(7) as f64 / 2.0);
            c.uncertain = pick(4) == 0;
            if c.uncertain && pick(2) == 0 {
                c.slots.clear();
            } else if pick(4) == 0 {
                c.slots
                    .push(slot(1 + pick(5) as u8, 480 + 60 * pick(6) as u16));
            }
            for s in &mut c.slots {
                s.campus = [None, Some("A".into()), Some("B".into())][pick(3) as usize].clone();
            }
            classes.push(c);
        }
        let min = pick(6) as f64;
        let mut q = request(&classes, min, min + pick(6) as f64);
        q.travel_minutes = pick(4) as u16 * 10;
        q.avoid_early = pick(2) == 0;
        q.required_ids = classes
            .iter()
            .filter(|_| pick(6) == 0)
            .map(|c| c.id.clone())
            .collect();
        q.unavailable.push(BlockedTime {
            day: 1 + pick(5) as u8,
            start: 550,
            end: 720,
        });
        let expected = brute_force(&q, &classes);
        let result = solve(&q, classes);
        assert!(result.complete);
        assert_eq!(summarize(&result.plans), expected, "case {case}");
        nodes += result.examined;
        total += (1 << n) - 1;
        solved += usize::from(!result.plans.is_empty());
    }
    eprintln!(
        "512 cases, {solved} feasible, {total} subsets vs {nodes} search nodes in {:?}",
        start.elapsed()
    );
}

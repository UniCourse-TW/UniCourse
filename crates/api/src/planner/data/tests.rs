use unicourse_catalog::Meeting;

use super::*;

fn offering(school: &str, entries: &[(u8, &str, &str)], raw: &str) -> Offering {
    Offering {
        id: "1".into(),
        school: school.into(),
        school_name: school.into(),
        term: "115-1".into(),
        course_code: "TEST101".into(),
        class_code: None,
        source_id: "demo-1".into(),
        title: "合成課程".into(),
        title_en: None,
        instructors: vec![],
        department: None,
        department_code: None,
        credits: Some(3.0),
        requirement: None,
        requirement_text: None,
        schedule: Some(
            entries
                .iter()
                .map(|(day, codes, room)| Meeting {
                    day: *day,
                    periods: codes.chars().map(|c| c.to_string()).collect(),
                    location: (!room.is_empty()).then(|| room.to_string()),
                })
                .collect(),
        ),
        schedule_text: (!raw.is_empty()).then(|| raw.to_string()),
        capacity: None,
        enrolled: None,
        language: None,
        campus: None,
        grade: None,
        description: None,
        syllabus_url: None,
        source_url: "https://example.org/".into(),
        notes: None,
        extra: None,
        imported_at: String::new(),
        is_demo: true,
        active: true,
    }
}

#[test]
fn lunch_is_school_specific_and_breaks_are_not_class_time() {
    let n = normalize(&offering(
        "nthu",
        &[(2, "234", "LS II生二 113"), (2, "n5", "LS II生二220")],
        "LS II生二 113\tT2T3T4\nLS II生二220\tTnT5",
    ));
    let y = normalize(&offering(
        "nycu",
        &[(2, "yzn5d", "EC123")],
        "Tyzn5d-EC123[GF]",
    ));
    assert!(!n.uncertain && !y.uncertain);
    let intervals = |c: &Candidate| c.slots.iter().map(|s| (s.start, s.end)).collect::<Vec<_>>();
    assert_eq!(
        intervals(&n),
        [(540, 590), (610, 660), (670, 720), (730, 780), (800, 850)]
    );
    assert_eq!(
        intervals(&y),
        [(360, 410), (420, 470), (740, 790), (800, 850), (1290, 1340)]
    );
    assert_eq!(n.slots[3].campus.as_deref(), Some("校本部"));
    assert_eq!(n.slots[3].location.as_deref(), Some("LS II生二220"));
}

#[test]
fn campuses_follow_each_meeting_and_parallel_rooms_do_not_self_conflict() {
    let y = normalize(&offering(
        "nycu",
        &[(3, "78", "EC114"), (3, "78", "EC122"), (3, "a", "YL839")],
        "W78-EC114[GF],W78-EC122[GF],Wa-YL839[YM]",
    ));
    assert!(!y.uncertain);
    assert_eq!(y.slots.len(), 3);
    assert_eq!(y.slots[0].location.as_deref(), Some("EC114、EC122"));
    assert_eq!(y.slots[0].campus.as_deref(), Some("新竹光復校區"));
    assert_eq!(y.slots[2].campus.as_deref(), Some("台北陽明校區"));
    let n = normalize(&offering(
        "nthu",
        &[(1, "3", "NANDA南6A103"), (1, "4", "DELTA台達103")],
        "",
    ));
    assert_eq!(n.slots[0].campus.as_deref(), Some("南大校區"));
    assert_eq!(n.slots[1].campus.as_deref(), Some("校本部"));
}

#[test]
fn partial_unknown_or_absent_times_are_never_confirmed_or_exported() {
    for o in [
        offering("nthu", &[(1, "1z", "")], ""),
        offering("nthu", &[(1, "1", "")], "M1\n待定"),
        offering("nycu", &[(1, "1", "")], "M1-,未排定"),
        offering("nycu", &[(1, "1", "")], "M12-"),
        offering("nycu", &[(1, "1", "")], "M1-（單週）"),
        offering("nycu", &[(1, "1", "")], "M1-A[GF] W2-B[YM]"),
        offering("nthu", &[(8, "1", "")], ""),
        offering("nthu", &[], "M1"),
    ] {
        let c = normalize(&o);
        assert!(c.uncertain && !c.warnings.is_empty());
        assert!(c.slots.iter().all(|slot| slot.dates.is_empty()));
    }
    let mut o = offering("nthu", &[(1, "1", "")], "");
    o.term = "114-2".into();
    let c = normalize(&o);
    assert!(c.uncertain && c.slots[0].dates.is_empty());
    o.schedule = None;
    assert!(normalize(&o).slots.is_empty());
}

#[test]
fn school_holidays_and_weekends_follow_the_published_week_rows() {
    let mut o = offering("nthu", &[(3, "2", ""), (5, "3", ""), (7, "3", "")], "");
    let n = normalize(&o);
    o.school = "nycu".into();
    let y = normalize(&o);
    for (c, closed, open) in [
        (&n, "2026-11-11", "2026-11-18"),
        (&y, "2026-11-18", "2026-11-11"),
    ] {
        assert!(!c.slots[0].dates.contains(&closed.to_string()));
        assert!(c.slots[0].dates.contains(&open.to_string()));
        assert_eq!(c.slots[0].dates.len(), 15);
        assert_eq!(c.slots[1].dates.len(), 13);
        assert_eq!(c.slots[2].dates[0], "2026-09-13");
        assert_eq!(c.slots[2].dates.last().unwrap(), "2026-12-20");
        assert_eq!(c.slots[2].dates.len(), 14);
    }
    o.term = "115-2".into();
    let s = normalize(&o);
    assert_eq!(s.slots[0].dates[0], "2027-02-17");
    assert_eq!(s.slots[0].dates.last().unwrap(), "2027-06-02");
    assert!(!s.slots[0].dates.contains(&"2027-04-07".to_string()));
    assert!(!s.slots[2].dates.contains(&"2027-02-28".to_string()));
}

#[test]
fn parity_counts_holidays_and_rejects_ambiguous_notes() {
    let mut o = offering("nthu", &[(1, "2", "")], "");
    o.notes = Some("雙週上課。".into());
    let c = normalize(&o);
    assert!(!c.uncertain);
    assert_eq!(c.slots[0].weeks, [2, 4, 6, 8, 10, 12, 14, 16]);
    assert_eq!(
        c.slots[0].dates,
        [
            "2026-09-14",
            "2026-10-12",
            "2026-11-09",
            "2026-11-23",
            "2026-12-07",
            "2026-12-21",
        ]
    );
    for note in [
        "隔週上課",
        "單週甲班、雙週乙班",
        "密集課程",
        "每週一 18:00 演習",
        "Recitation Wed 7–9 PM",
        "Recitation on Tuesdays",
        "演習課另行通知",
        "Evening tutorial 6～8 PM",
        "每週三晚上加開習題課",
        "上課時間另行通知",
        "上課時段另排",
        "討論課另排",
        "助教課另行安排",
        "TBD",
        "T.B.D.",
        "Time to be announced",
        "Time to be determined",
        "Evening tutorial on Tuesdays",
        "3/17、3/31 面授",
        "3月17日面授",
        "第 2 至 8 週上課",
        "第十週另上課",
        "每兩週上課一次",
        "every other week",
    ] {
        o.notes = Some(note.into());
        let c = normalize(&o);
        assert!(c.uncertain && c.slots[0].weeks.is_empty() && c.slots[0].dates.is_empty());
    }
    o.notes = Some("奇數週上課".into());
    assert_eq!(normalize(&o).slots[0].weeks, [1, 3, 5, 7, 9, 11, 13, 15]);
    o.notes = None;
    o.extra = Some(BTreeMap::from([(
        "週次".into(),
        ExtraValue::Text("單週".into()),
    )]));
    assert_eq!(normalize(&o).slots[0].weeks, [1, 3, 5, 7, 9, 11, 13, 15]);
    o.notes = Some("雙週".into());
    assert!(normalize(&o).uncertain);
}

#[test]
fn ordinary_restrictions_and_sports_do_not_suppress_dates() {
    let mut o = offering("nthu", &[(2, "1", "")], "T1");
    for text in [
        "Basketball",
        "football",
        "Softball",
        "限大學部1-2年級",
        "03-5712121",
        "GPA 3.5",
        "2.5 學分",
    ] {
        o.notes = Some(text.into());
        let c = normalize(&o);
        assert!(!c.uncertain && !c.slots[0].dates.is_empty(), "{text}");
    }
    for text in [
        "時間TBA",
        "T.B.A.",
        "上課 3.12",
        "2027-03-12",
        "3-12 上課",
        "另有 2-4 節",
    ] {
        o.notes = Some(text.into());
        let c = normalize(&o);
        assert!(c.uncertain && c.slots[0].dates.is_empty(), "{text}");
    }
}

#[test]
fn conditional_plum_blossom_break_is_flagged_only_for_affected_slots() {
    let mut o = offering(
        "nycu",
        &[(5, "45", "A"), (5, "6", "B")],
        "F45-A[GF],F6-B[YM]",
    );
    o.term = "115-2".into();
    let c = normalize(&o);
    assert!(!c.uncertain && c.partial_dates);
    let scheduled = |i: usize| c.slots[i].dates.contains(&"2027-02-26".to_string());
    assert!(scheduled(0) && !scheduled(1) && scheduled(2));
}

#[test]
fn numeric_rooms_are_not_date_ranges_and_unknown_campuses_are_not_inferred() {
    let c = normalize(&offering("nycu", &[(1, "12", "303")], "M12-303[GF]"));
    assert!(!c.uncertain);
    assert_eq!(c.slots[0].campus.as_deref(), Some("新竹光復校區"));
    let multi = normalize(&offering(
        "nycu",
        &[(1, "1", "A"), (1, "1", "B")],
        "M1-A[GF],M1-B[YM]",
    ));
    assert!(multi.slots[0].campus.is_none() && !multi.warnings.is_empty());
    let n = normalize(&offering(
        "nthu",
        &[(2, "34", "示範館 101"), (4, "3", "示範館 101")],
        "T3T4R3 示範館101",
    ));
    assert!(!n.uncertain && n.slots[0].campus.is_none());
}

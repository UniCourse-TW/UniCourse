//! The snapshot stores each school's period labels, not universal clock times.
//! See docs/planner-sources.md for the official tables and calendar exceptions.

use std::collections::{BTreeMap, BTreeSet};

use unicourse_catalog::{ExtraValue, Offering};

use super::{Candidate, TimeSlot};

#[cfg(test)]
mod tests;

fn start(school: &str, code: &str) -> Option<u16> {
    // Each period is 50 minutes. Breaks (including lunch) are not class time.
    match (school, code) {
        ("nycu", "y") => Some(360),
        ("nycu", "z") => Some(420),
        ("nthu", "n") => Some(730),
        ("nycu", "n") => Some(740),
        ("nthu" | "nycu", "1") => Some(480),
        ("nthu" | "nycu", "2") => Some(540),
        ("nthu" | "nycu", "3") => Some(610),
        ("nthu" | "nycu", "4") => Some(670),
        ("nthu" | "nycu", "5") => Some(800),
        ("nthu" | "nycu", "6") => Some(860),
        ("nthu" | "nycu", "7") => Some(930),
        ("nthu" | "nycu", "8") => Some(990),
        ("nthu" | "nycu", "9") => Some(1050),
        ("nthu" | "nycu", "a") => Some(1110),
        ("nthu" | "nycu", "b") => Some(1170),
        ("nthu" | "nycu", "c") => Some(1230),
        ("nthu" | "nycu", "d") => Some(1290),
        _ => None,
    }
}

// The two published calendars use Sunday-to-Saturday week numbers, even though
// the first class is on Monday. Never roll an unverified term forward by a year.
fn dates(term: &str, school: &str, slot: &TimeSlot, plum_break: bool) -> Vec<String> {
    let (year, mut month, sunday, holidays): (u16, u16, u16, &[u16]) = match term {
        "115-1" => (2026, 9, 6, &[925, 928, 1009, 1010, 1025, 1026, 1225]),
        "115-2" => (2027, 2, 14, &[228, 301, 404, 405, 406, 407, 430, 501]),
        _ => return vec![],
    };
    let mut result = Vec::new();
    let mut day = sunday + u16::from(slot.day % 7);
    for week in 1..=16 {
        let month_days = match month {
            2 => 28, // February 2027
            4 | 6 | 9 | 11 => 30,
            _ => 31,
        };
        if day > month_days {
            day -= month_days;
            month += 1;
        }
        let md = month * 100 + day;
        let closed = holidays.contains(&md)
            || matches!((school, md), ("nthu", 1111) | ("nycu", 1118 | 403))
            || (plum_break && md == 226);
        if !(closed || (week == 1 && slot.day == 7))
            && (slot.weeks.is_empty() || slot.weeks.contains(&week))
        {
            result.push(format!("{year}-{month:02}-{day:02}"));
        }
        day += 7;
    }
    result
}

fn campus_from_room(room: &str) -> Option<&'static str> {
    let room = room.trim();
    if room.contains("南大") || room.starts_with("Nanda") || room.starts_with("NAND") {
        Some("南大校區")
    } else if room.contains("高雄") || room.starts_with("KHH") {
        Some("高雄校區")
    } else if room.starts_with("Kinmen") || room.contains("金門") {
        Some("金門")
    } else if room.contains("中研院") || room.starts_with("SINICA") {
        Some("中研院")
    } else if [
        "BMES",
        "CC計中",
        "CHE",
        "CII",
        "Counsel",
        "DELTA",
        "D-Ren",
        "D-Shi",
        "EDU",
        "EECS",
        "C.L.Liu",
        "ENG I",
        "ESS",
        "GEN I",
        "HSS",
        "LIT",
        "LS I",
        "LTM",
        "MS",
        "MXIC",
        "NTHU Lab",
        "PHYS",
        "STC",
        "TSMC",
        "COE",
        "校本部",
    ]
    .iter()
    .any(|code| room.starts_with(code))
    {
        Some("校本部")
    } else {
        None
    }
}

fn nycu_campus(entry: &str) -> Option<&'static str> {
    match entry.rsplit_once('[')?.1 {
        "GF]" => Some("新竹光復校區"),
        "BA]" => Some("新竹博愛校區"),
        "YM]" => Some("台北陽明校區"),
        "BM]" => Some("台北北門校區"),
        "LJ]" => Some("新竹六家校區"),
        "GR]" => Some("台南歸仁校區"),
        "KS]" => Some("高雄校區"),
        _ => None,
    }
}

#[derive(Default)]
struct Places<'a> {
    rooms: BTreeSet<&'a str>,
    campuses: BTreeSet<&'a str>,
}

type Meetings<'a> = BTreeMap<(u8, u16), Places<'a>>;

// A crawler can skip malformed entries and still return Some(schedule). Check
// that every raw day/period survived, and recover per-entry NYCU campus codes
// that are stripped from location and omitted from campus on mixed-site courses.
fn check_raw(o: &Offering, raw: &str, meetings: &mut Meetings<'_>) -> bool {
    let mut found = BTreeSet::new();
    for entry in raw
        .split([',', '，', ';', '；', '\n', '\r'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let (codes, campus) = if o.school == "nycu" {
            // "M1-A[GF] W2-B[YM]" would otherwise look like one long room name.
            if entry
                .split_once(']')
                .is_some_and(|(_, suffix)| !suffix.is_empty())
            {
                return false;
            }
            let codes = entry
                .split_once('-')
                .map_or(entry, |(codes, _)| codes.trim());
            (codes, nycu_campus(entry))
        } else if let Some((_, codes)) = entry.split_once('\t') {
            (codes.trim(), None)
        } else if let Some((codes, room)) = entry.split_once(' ') {
            // Synthetic fixture format ("T3T4R3 示範館101").
            let compact = room.replace(' ', "");
            if !meetings
                .values()
                .any(|p| p.rooms.iter().any(|r| r.replace(' ', "") == compact))
            {
                return false;
            }
            (codes, None)
        } else {
            (entry, None)
        };
        let mut day = 0;
        let mut needs_period = false;
        for c in codes.chars() {
            if let Some(index) = "MTWRFSU".find(c) {
                if needs_period {
                    return false;
                }
                day = index as u8 + 1;
                needs_period = true;
            } else {
                let Some(t) = start(&o.school, c.encode_utf8(&mut [0; 4])) else {
                    return false;
                };
                let Some(place) = meetings.get_mut(&(day, t)) else {
                    return false;
                };
                if let Some(name) = campus {
                    place.campuses.insert(name);
                }
                found.insert((day, t));
                needs_period = false;
            }
        }
        if needs_period || day == 0 {
            return false;
        }
    }
    found.len() == meetings.len()
}

// The real feeds also carry exceptions (specific dates, extra evening
// exercises, intensive courses) in free text. A date might be a registration
// deadline, but it is safer to flag that class than invent 16 occurrences.
fn special_timing(text: &str, notes: bool) -> bool {
    // Use English word boundaries so "basketball" does not imply "TBA".
    if text
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|word| matches!(word, "tba" | "tbd"))
        || text.contains("t.b.a")
        || text.contains("t.b.d")
    {
        return true;
    }
    for (index, sep) in text.char_indices() {
        let before = &text[..index];
        let after = &text[index + sep.len_utf8()..];
        if !before.ends_with(|c: char| c.is_ascii_digit())
            || !after.starts_with(|c: char| c.is_ascii_digit())
        {
            continue;
        }
        if matches!(sep, '/' | '月' | ':' | '：') {
            return true;
        }
        if notes && matches!(sep, '-' | '–' | '—' | '~' | '～' | '.') {
            // Keep plausible dates and hours, but ignore telephone numbers,
            // grade restrictions and decimal credits/GPAs.
            let left = before.trim_end_matches(|c: char| c.is_ascii_digit());
            let right = after.trim_start_matches(|c: char| c.is_ascii_digit());
            let first = &before[left.len()..];
            let last = &after[..after.len() - right.len()];
            if right.trim_start().starts_with("年級")
                || right.trim_start().starts_with("學分")
                || left.trim_end().ends_with("gpa")
            {
                continue;
            }
            if first.len() <= 2
                && last.len() <= 2
                && (1..=31).contains(&last.parse::<u8>().unwrap_or(0))
            {
                return true;
            }
        }
    }
    // Free-text ranges such as 第 2 至 8 週 or 第十週另上課 are not
    // evidence for a full semester of weekly meetings.
    if text.split('第').skip(1).any(|tail| {
        tail.split_once('週').is_some_and(|(number, _)| {
            !number.is_empty()
                && number.chars().all(|c| {
                    c.is_numeric()
                        || c.is_whitespace()
                        || "一二三四五六七八九十至到、~～-–".contains(c)
                })
        })
    }) {
        return true;
    }
    const MARKERS: &[&str] = &[
        "單週",
        "雙週",
        "隔週",
        "奇數週",
        "偶數週",
        "每兩週",
        "每二週",
        "every other week",
        "recitation",
        "tutorial",
        "discussion section",
        "to be announced",
        "to be determined",
        "演習課",
        "習題課",
        "討論課",
        "助教課",
        "上課時間另",
        "上課時段另",
        "上課地點及時間另",
        "時間另行通知",
        "另排上課",
        "另行通知上課",
        "尚未排課",
        "單雙",
        "odd week",
        "even week",
        "biweekly",
        "密集",
        "集中授課",
        "前八週",
        "後八週",
        "前8週",
        "後8週",
        "上課日期",
        "另訂",
        "未定",
        "待定",
        "未排定",
        "另行公告上課",
        "另行安排上課",
        "提前上課",
        "提早於開學",
        "彈性補課",
        "起迄時間",
        "上課節次詳",
        "上課時間請",
        "上課時間詳",
    ];
    MARKERS.iter().any(|marker| text.contains(marker))
}

// Only a course-wide, explicit parity label can narrow the conflict check.
// A reference to one odd/even week in prose is not a recurrence rule.
fn recurrence(o: &Offering) -> Option<Vec<u8>> {
    #[derive(Clone, Copy, PartialEq)]
    enum Pattern {
        Every,
        Odd,
        Even,
    }
    let mut pattern = None;
    let mut fields = vec![];
    for key in ["上課週次", "週次"] {
        match o.extra.as_ref().and_then(|e| e.get(key)) {
            Some(ExtraValue::Text(label)) => fields.push((label.as_str(), true)),
            None | Some(ExtraValue::Null) => (),
            _ => return None,
        }
    }
    if let Some(notes) = &o.notes {
        fields.push((notes, false));
    }
    for (text, explicit) in fields {
        let norm = text
            .trim()
            .trim_end_matches('。')
            .replace('周', "週")
            .to_ascii_lowercase();
        let rule = match norm.as_str() {
            "單週" | "單週上課" | "奇數週" | "奇數週上課" | "odd weeks" => {
                Pattern::Odd
            }
            "雙週" | "雙週上課" | "偶數週" | "偶數週上課" | "even weeks" => {
                Pattern::Even
            }
            "每週" | "每週上課" | "weekly" => Pattern::Every,
            _ if explicit || special_timing(&norm, true) => return None,
            _ => continue,
        };
        if pattern.replace(rule).is_some_and(|old| old != rule) {
            return None;
        }
    }
    Some(match pattern.unwrap_or(Pattern::Every) {
        Pattern::Every => vec![],
        Pattern::Odd => (1..=16).step_by(2).collect(),
        Pattern::Even => (2..=16).step_by(2).collect(),
    })
}

pub(super) fn normalize(o: &Offering) -> Candidate {
    let mut meetings = Meetings::new();
    let mut incomplete = false;
    for m in o.schedule.iter().flatten() {
        if !(1..=7).contains(&m.day) || m.periods.is_empty() {
            incomplete = true;
            continue;
        }
        for code in &m.periods {
            let Some(t) = start(&o.school, code) else {
                incomplete = true;
                continue;
            };
            let place = meetings.entry((m.day, t)).or_default();
            if let Some(room) = m
                .location
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                place.rooms.insert(room);
                if o.school == "nthu"
                    && let Some(name) = campus_from_room(room)
                {
                    place.campuses.insert(name);
                }
            }
        }
    }

    let mut warnings = Vec::new();
    if meetings.is_empty() {
        incomplete = true;
        warnings.push("沒有可辨識的上課時間，請向開課單位確認。".into());
    } else {
        if let Some(raw) = &o.schedule_text {
            incomplete |= !check_raw(o, raw, &mut meetings)
                || special_timing(&raw.replace('周', "週").to_ascii_lowercase(), false);
        }
        if incomplete {
            warnings.push("有節次無法辨識或原始時間不符，只檢查已知時段，不匯出此班。".into());
        }
    }

    let weeks = recurrence(o);
    if weeks.is_none() {
        warnings.push("上課週次或日期待確認，暫按每週檢查且不匯出。".into());
    }
    let supported = matches!(o.term.as_str(), "115-1" | "115-2");
    if !supported {
        warnings.push("此學期缺少核實的節次與校曆，依現行節次試排，無法匯出。".into());
    }
    let known_timing = !incomplete && supported && weeks.is_some();
    let mut plum_break = false;
    let mut slots = Vec::new();
    for ((day, start), place) in meetings {
        let campus = match place.campuses.len() {
            0 => o.campus.clone(),
            1 => place.campuses.first().map(|s| s.to_string()),
            _ => None,
        };
        let mut slot = TimeSlot {
            day,
            start,
            end: start + 50,
            campus,
            location: (!place.rooms.is_empty())
                .then(|| place.rooms.into_iter().collect::<Vec<_>>().join("、")),
            weeks: if known_timing {
                weeks.clone().unwrap_or_default()
            } else {
                vec![]
            },
            dates: vec![],
        };
        if known_timing {
            let affected = o.term == "115-2"
                && day == 5
                && (720..1080).contains(&start)
                && (o.school == "nthu"
                    || slot.campus.as_deref().is_none_or(|c| c.contains("光復")))
                && (slot.weeks.is_empty() || slot.weeks.contains(&2));
            plum_break |= affected;
            slot.dates = dates(&o.term, &o.school, &slot, affected);
        }
        slots.push(slot);
    }
    if slots.iter().any(|s| s.campus.is_none()) {
        warnings.push("部分校區未明，同校移動時間請自行確認。".into());
    }
    if plum_break {
        warnings.push("2/26 下午可能因梅竹賽停課，匯出略過該次，請核對校區、學制與公告。".into());
    }
    Candidate {
        id: o.id.clone(),
        school: o.school.clone(),
        course_code: o.course_code.clone(),
        credits: o.credits,
        slots,
        uncertain: !known_timing,
        partial_dates: plum_break,
        warnings,
    }
}

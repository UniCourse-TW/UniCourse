//! Side-by-side comparison of shortlisted offerings (docs/shortlist.md). Each item keeps the two
//! identities apart: the term-specific offering (班次) as published, and the cross-term course
//! `(school, course_code)` it belongs to, summarised over every imported term. The comparability rules
//! (what counts as published, which differences make numbers incomparable, overlapping meetings) live
//! here so every client states them the same way.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::Serialize;
use sqlx::{FromRow, PgPool};
use utoipa::ToSchema;

use crate::{
    CourseRatingStats, EnrollmentPoint, ExternalSourceCount, Meeting, OFFERINGS, Offering,
    RatingStats, course_rating_stats, source_label,
};

/// Most offerings one comparison request may name (the shortlist limit).
pub const COMPARE_LIMIT: usize = 50;

/// What the school published for this offering's seats. Capacity 0 is how several schools leave 名額
/// blank, so it counts as unpublished.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Seats {
    #[schema(required = true)]
    pub enrolled: Option<i32>,
    /// Published capacity (名額); `null` when missing or 0.
    #[schema(required = true)]
    pub capacity: Option<i32>,
    /// `enrolled / capacity` when both are published.
    #[schema(required = true)]
    pub fill_ratio: Option<f64>,
}

impl Seats {
    pub fn of(offering: &Offering) -> Self {
        let capacity = offering.capacity.filter(|capacity| *capacity > 0);
        Self {
            enrolled: offering.enrolled,
            capacity,
            fill_ratio: match (offering.enrolled, capacity) {
                (Some(enrolled), Some(capacity)) => Some(f64::from(enrolled) / f64::from(capacity)),
                _ => None,
            },
        }
    }
}

/// The cross-term course `(school, courseCode)` over every imported term, withdrawn offerings included.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CourseSummary {
    pub school: String,
    pub course_code: String,
    /// Title of the newest offering.
    pub title: String,
    /// Imported terms with at least one offering.
    pub terms: i64,
    pub first_term: String,
    pub last_term: String,
    /// Offerings over all terms.
    pub offerings: i64,
    /// Sum of published enrolment; `null` when no term published it.
    #[schema(required = true)]
    pub enrolled_total: Option<i64>,
    /// Terms whose total includes published enrolment.
    pub enrolled_terms: i64,
    /// Sum of published capacity (0 counts as unpublished); `null` when none was published.
    #[schema(required = true)]
    pub capacity_total: Option<i64>,
    pub capacity_terms: i64,
    /// Per-term sums over the term's offerings, oldest first.
    pub series: Vec<EnrollmentPoint>,
    /// Newest term with an active offering, if any.
    #[schema(required = true)]
    pub latest_active_term: Option<String>,
    /// An active offering of `latestActiveTerm` (the requested one when it is in that term).
    #[schema(required = true)]
    pub latest_active_offering_id: Option<String>,
    /// Active offerings in `latestActiveTerm`.
    pub latest_active_sections: i64,
}

/// Indexed review posts for the course (docs/external-reviews.md).
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ExternalSummary {
    /// Whether any review board is indexed for the school; without one, 0 posts means "not covered",
    /// not "nobody wrote about it".
    pub indexed: bool,
    /// Posts matched to the course, by source.
    pub sources: Vec<ExternalSourceCount>,
    /// Of those, posts that name one of this offering's teachers.
    pub teacher_posts: i64,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CompareItem {
    pub offering: Offering,
    pub seats: Seats,
    pub course: CourseSummary,
    /// Site ratings belong to the cross-term course.
    pub ratings: RatingStats,
    pub external: ExternalSummary,
}

/// A difference that changes how the numbers may be read, stated once for the whole comparison.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CompareNoteKind {
    /// Offerings from different terms: enrolment is each term's own snapshot.
    DifferentTerms,
    /// Offerings from different schools: periods, credits and enrolment rules differ per school.
    DifferentSchools,
    /// These offerings have no published enrolment.
    EnrollmentUnpublished,
    /// These offerings have no published capacity (missing or 0).
    CapacityUnpublished,
    /// The course's cumulative enrolment leaves out terms without published enrolment.
    HistoryPartial,
    /// Two offerings of the same school and term meet in the same period.
    ScheduleOverlap,
    /// These offerings have no structured meeting times, so overlaps cannot be checked.
    ScheduleUnknown,
    /// The school no longer lists these offerings.
    Withdrawn,
    /// The course has a newer term than these offerings.
    NewerTerm,
    /// Synthetic demo data.
    Demo,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CompareNote {
    pub kind: CompareNoteKind,
    /// Offering IDs the note is about, in comparison order.
    pub offering_ids: Vec<String>,
    /// Terms involved (`differentTerms`, `newerTerm`).
    pub terms: Vec<String>,
    /// Weekday 1–7 of an overlap.
    #[schema(required = true)]
    pub day: Option<u8>,
    /// Shared period labels of an overlap.
    pub periods: Vec<String>,
}

impl CompareNote {
    fn new(kind: CompareNoteKind, offering_ids: Vec<String>) -> Self {
        Self {
            kind,
            offering_ids,
            terms: Vec::new(),
            day: None,
            periods: Vec::new(),
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct Comparison {
    /// Known offerings in request order, deduplicated; unknown IDs are omitted.
    pub items: Vec<CompareItem>,
    pub notes: Vec<CompareNote>,
}

#[derive(FromRow)]
struct TermRow {
    school: String,
    course_code: String,
    term: String,
    enrolled: Option<i64>,
    capacity: Option<i64>,
    offerings: i64,
    active_offerings: i64,
    active_offering_id: Option<String>,
    title: String,
}

#[derive(FromRow)]
struct ExternalRow {
    school: String,
    course_code: String,
    source: String,
    count: i64,
}

/// Single snapshot of the named sections, including inactive ones, in first-seen order.
/// Omit missing IDs. Callers that require a complete set must check the result length.
pub async fn offerings_by_id(pool: &PgPool, ids: &[i64]) -> Result<Vec<Offering>, sqlx::Error> {
    let mut seen = BTreeSet::new();
    let ids: Vec<i64> = ids.iter().copied().filter(|id| seen.insert(*id)).collect();
    let rows: Vec<Offering> = sqlx::query_as(&format!("{OFFERINGS} WHERE offering.id = ANY($1)"))
        .bind(&ids)
        .fetch_all(pool)
        .await?;
    let mut by_id: HashMap<String, Offering> = rows
        .into_iter()
        .map(|offering| (offering.id.clone(), offering))
        .collect();
    Ok(ids
        .iter()
        .filter_map(|id| by_id.remove(&id.to_string()))
        .collect())
}

/// Offerings by ID with their course summaries, ratings and indexed posts, plus the notes that apply.
pub async fn compare(pool: &PgPool, ids: &[i64]) -> Result<Comparison, sqlx::Error> {
    let offerings = offerings_by_id(pool, ids).await?;
    let mut keys: Vec<(String, String)> = Vec::new();
    for offering in &offerings {
        let key = (offering.school.clone(), offering.course_code.clone());
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    let (schools, codes): (Vec<_>, Vec<_>) = keys.iter().cloned().unzip();
    let terms: Vec<TermRow> = sqlx::query_as(
        "SELECT offering.school, offering.course_code, offering.term,
             sum(offering.enrolled)::bigint AS enrolled,
             sum(NULLIF(offering.capacity, 0))::bigint AS capacity,
             count(*) AS offerings,
             count(*) FILTER (WHERE offering.active) AS active_offerings,
             (array_agg(offering.id::text ORDER BY offering.id) FILTER (WHERE offering.active))[1]
                 AS active_offering_id,
             (array_agg(offering.title ORDER BY offering.active DESC, offering.id DESC))[1] AS title
         FROM offerings AS offering
         JOIN unnest($1::text[], $2::text[]) AS key(school, course_code)
             ON (offering.school, offering.course_code) = (key.school, key.course_code)
         GROUP BY offering.school, offering.course_code, offering.term
         ORDER BY offering.school, offering.course_code, offering.term",
    )
    .bind(&schools)
    .bind(&codes)
    .fetch_all(pool)
    .await?;
    let external: Vec<ExternalRow> = sqlx::query_as(
        "SELECT review.school, review.course_code, review.source, count(*) AS count
         FROM external_reviews AS review
         JOIN unnest($1::text[], $2::text[]) AS key(school, course_code)
             ON (review.school, review.course_code) = (key.school, key.course_code)
         GROUP BY review.school, review.course_code, review.source
         ORDER BY count(*) DESC, review.source",
    )
    .bind(&schools)
    .bind(&codes)
    .fetch_all(pool)
    .await?;
    let indexed_schools: Vec<String> =
        sqlx::query_scalar("SELECT DISTINCT school FROM external_reviews WHERE school = ANY($1)")
            .bind(&schools)
            .fetch_all(pool)
            .await?;
    let key_refs: Vec<(&str, &str)> = keys
        .iter()
        .map(|(school, code)| (school.as_str(), code.as_str()))
        .collect();
    let ratings: Vec<CourseRatingStats> = if key_refs.is_empty() {
        Vec::new()
    } else {
        course_rating_stats(pool, &key_refs).await?
    };

    let mut items = Vec::with_capacity(offerings.len());
    for offering in offerings {
        let teacher_posts: i64 = if offering.instructors.is_empty() {
            0
        } else {
            sqlx::query_scalar(
                "SELECT count(*) FROM external_reviews
                 WHERE school = $1 AND course_code = $2
                     AND (instructor = ANY($3) OR teachers && $3)",
            )
            .bind(&offering.school)
            .bind(&offering.course_code)
            .bind(&offering.instructors)
            .fetch_one(pool)
            .await?
        };
        let course_terms: Vec<&TermRow> = terms
            .iter()
            .filter(|row| row.school == offering.school && row.course_code == offering.course_code)
            .collect();
        let course = summarise(&offering, &course_terms);
        let stats = ratings
            .iter()
            .find(|row| row.school == offering.school && row.course_code == offering.course_code)
            .map(|row| RatingStats {
                count: row.stats.count,
                average: row.stats.average,
                histogram: row.stats.histogram.clone(),
            })
            .unwrap_or(RatingStats {
                count: 0,
                average: None,
                histogram: vec![0; 5],
            });
        let sources = external
            .iter()
            .filter(|row| row.school == offering.school && row.course_code == offering.course_code)
            .map(|row| ExternalSourceCount {
                source: row.source.clone(),
                source_label: source_label(&row.source).to_owned(),
                count: row.count,
            })
            .collect();
        items.push(CompareItem {
            seats: Seats::of(&offering),
            external: ExternalSummary {
                indexed: indexed_schools.contains(&offering.school),
                sources,
                teacher_posts,
            },
            ratings: stats,
            course,
            offering,
        });
    }
    let notes = notes(&items);
    Ok(Comparison { items, notes })
}

fn summarise(offering: &Offering, rows: &[&TermRow]) -> CourseSummary {
    let mut enrolled_total = None;
    let mut capacity_total = None;
    for row in rows {
        if let Some(value) = row.enrolled {
            *enrolled_total.get_or_insert(0) += value;
        }
        if let Some(value) = row.capacity {
            *capacity_total.get_or_insert(0) += value;
        }
    }
    let latest_active = rows.iter().rev().find(|row| row.active_offerings > 0);
    CourseSummary {
        school: offering.school.clone(),
        course_code: offering.course_code.clone(),
        title: rows
            .last()
            .map_or_else(|| offering.title.clone(), |row| row.title.clone()),
        terms: rows.len() as i64,
        first_term: rows
            .first()
            .map_or_else(|| offering.term.clone(), |row| row.term.clone()),
        last_term: rows
            .last()
            .map_or_else(|| offering.term.clone(), |row| row.term.clone()),
        offerings: rows.iter().map(|row| row.offerings).sum(),
        enrolled_total,
        enrolled_terms: rows.iter().filter(|row| row.enrolled.is_some()).count() as i64,
        capacity_total,
        capacity_terms: rows.iter().filter(|row| row.capacity.is_some()).count() as i64,
        series: rows
            .iter()
            .map(|row| EnrollmentPoint {
                term: row.term.clone(),
                enrolled: row.enrolled,
                capacity: row.capacity,
            })
            .collect(),
        latest_active_term: latest_active.map(|row| row.term.clone()),
        latest_active_offering_id: latest_active.and_then(|row| {
            if row.term == offering.term && offering.active {
                Some(offering.id.clone())
            } else {
                row.active_offering_id.clone()
            }
        }),
        latest_active_sections: latest_active.map_or(0, |row| row.active_offerings),
    }
}

/// `(day, period)` pairs an offering meets in.
fn slots(meetings: &[Meeting]) -> BTreeSet<(u8, &str)> {
    meetings
        .iter()
        .flat_map(|meeting| {
            meeting
                .periods
                .iter()
                .map(move |period| (meeting.day, period.as_str()))
        })
        .collect()
}

fn ids<'a>(items: impl IntoIterator<Item = &'a CompareItem>) -> Vec<String> {
    items
        .into_iter()
        .map(|item| item.offering.id.clone())
        .collect()
}

/// The comparability notes for a set of items, in a fixed order.
pub fn notes(items: &[CompareItem]) -> Vec<CompareNote> {
    let mut notes = Vec::new();
    let terms: BTreeSet<&str> = items
        .iter()
        .map(|item| item.offering.term.as_str())
        .collect();
    if terms.len() > 1 {
        let mut note = CompareNote::new(CompareNoteKind::DifferentTerms, ids(items));
        note.terms = terms.iter().rev().map(|term| (*term).to_owned()).collect();
        notes.push(note);
    }
    let schools: BTreeSet<&str> = items
        .iter()
        .map(|item| item.offering.school.as_str())
        .collect();
    if schools.len() > 1 {
        notes.push(CompareNote::new(
            CompareNoteKind::DifferentSchools,
            ids(items),
        ));
    }
    let mut push = |kind, matching: Vec<&CompareItem>| {
        if !matching.is_empty() {
            notes.push(CompareNote::new(kind, ids(matching)));
        }
    };
    push(
        CompareNoteKind::EnrollmentUnpublished,
        items
            .iter()
            .filter(|item| item.seats.enrolled.is_none())
            .collect(),
    );
    push(
        CompareNoteKind::CapacityUnpublished,
        items
            .iter()
            .filter(|item| item.seats.capacity.is_none())
            .collect(),
    );
    push(
        CompareNoteKind::HistoryPartial,
        items
            .iter()
            .filter(|item| {
                item.course.enrolled_total.is_some()
                    && item.course.enrolled_terms < item.course.terms
            })
            .collect(),
    );
    let mut overlaps = Vec::new();
    for (index, left) in items.iter().enumerate() {
        for right in &items[index + 1..] {
            let (a, b) = (&left.offering, &right.offering);
            if a.school != b.school || a.term != b.term {
                continue;
            }
            let (Some(a_meetings), Some(b_meetings)) = (&a.schedule, &b.schedule) else {
                continue;
            };
            let shared: BTreeMap<u8, Vec<String>> = slots(a_meetings)
                .intersection(&slots(b_meetings))
                .fold(BTreeMap::new(), |mut days, (day, period)| {
                    days.entry(*day)
                        .or_insert_with(Vec::new)
                        .push((*period).to_owned());
                    days
                });
            for (day, periods) in shared {
                let mut note = CompareNote::new(
                    CompareNoteKind::ScheduleOverlap,
                    vec![a.id.clone(), b.id.clone()],
                );
                note.day = Some(day);
                note.periods = periods;
                overlaps.push(note);
            }
        }
    }
    notes.extend(overlaps);
    let mut push = |kind, matching: Vec<&CompareItem>| {
        if !matching.is_empty() {
            notes.push(CompareNote::new(kind, ids(matching)));
        }
    };
    push(
        CompareNoteKind::ScheduleUnknown,
        items
            .iter()
            .filter(|item| item.offering.schedule.as_ref().is_none_or(Vec::is_empty))
            .collect(),
    );
    push(
        CompareNoteKind::Withdrawn,
        items.iter().filter(|item| !item.offering.active).collect(),
    );
    let newer: Vec<&CompareItem> = items
        .iter()
        .filter(|item| {
            item.course
                .latest_active_term
                .as_deref()
                .is_some_and(|latest| latest > item.offering.term.as_str())
        })
        .collect();
    if !newer.is_empty() {
        let mut note = CompareNote::new(CompareNoteKind::NewerTerm, ids(newer.iter().copied()));
        note.terms = newer
            .iter()
            .filter_map(|item| item.course.latest_active_term.clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .rev()
            .collect();
        notes.push(note);
    }
    let mut push = |kind, matching: Vec<&CompareItem>| {
        if !matching.is_empty() {
            notes.push(CompareNote::new(kind, ids(matching)));
        }
    };
    push(
        CompareNoteKind::Demo,
        items.iter().filter(|item| item.offering.is_demo).collect(),
    );
    notes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offering(id: &str, school: &str, term: &str, schedule: Option<Vec<Meeting>>) -> Offering {
        Offering {
            id: id.to_owned(),
            school: school.to_owned(),
            school_name: school.to_owned(),
            term: term.to_owned(),
            course_code: format!("C{id}"),
            class_code: None,
            source_id: id.to_owned(),
            title: "示範".to_owned(),
            title_en: None,
            instructors: Vec::new(),
            department: None,
            department_code: None,
            credits: None,
            requirement: None,
            requirement_text: None,
            schedule,
            schedule_text: None,
            capacity: Some(0),
            enrolled: Some(10),
            language: None,
            campus: None,
            grade: None,
            description: None,
            syllabus_url: None,
            source_url: "https://example.com/".to_owned(),
            notes: None,
            extra: None,
            imported_at: "2026-12-10T00:00:00Z".to_owned(),
            is_demo: false,
            active: true,
        }
    }

    fn item(offering: Offering, latest: &str) -> CompareItem {
        let row = TermRow {
            school: offering.school.clone(),
            course_code: offering.course_code.clone(),
            term: latest.to_owned(),
            enrolled: Some(10),
            capacity: None,
            offerings: 1,
            active_offerings: 1,
            active_offering_id: Some("99".to_owned()),
            title: "示範".to_owned(),
        };
        CompareItem {
            seats: Seats::of(&offering),
            course: summarise(&offering, &[&row]),
            ratings: RatingStats {
                count: 0,
                average: None,
                histogram: vec![0; 5],
            },
            external: ExternalSummary {
                indexed: false,
                sources: Vec::new(),
                teacher_posts: 0,
            },
            offering,
        }
    }

    fn meeting(day: u8, periods: &[&str]) -> Meeting {
        Meeting {
            day,
            periods: periods.iter().map(|period| (*period).to_owned()).collect(),
            location: None,
        }
    }

    #[test]
    fn capacity_zero_is_unpublished() {
        let seats = Seats::of(&offering("1", "nthu", "115-1", None));
        assert_eq!(seats.capacity, None);
        assert_eq!(seats.fill_ratio, None);
    }

    #[test]
    fn overlaps_need_the_same_school_and_term() {
        let a = item(
            offering("1", "nthu", "115-1", Some(vec![meeting(2, &["3", "4"])])),
            "115-1",
        );
        let b = item(
            offering("2", "nthu", "115-1", Some(vec![meeting(2, &["4", "5"])])),
            "115-1",
        );
        let c = item(
            offering("3", "ntnu", "115-1", Some(vec![meeting(2, &["4"])])),
            "115-1",
        );
        let notes = notes(&[a, b, c]);
        let overlaps: Vec<_> = notes
            .iter()
            .filter(|note| note.kind == CompareNoteKind::ScheduleOverlap)
            .collect();
        assert_eq!(overlaps.len(), 1);
        assert_eq!(overlaps[0].offering_ids, ["1", "2"]);
        assert_eq!(overlaps[0].day, Some(2));
        assert_eq!(overlaps[0].periods, ["4"]);
        assert!(
            notes
                .iter()
                .any(|note| note.kind == CompareNoteKind::DifferentSchools)
        );
        assert!(
            notes
                .iter()
                .any(|note| note.kind == CompareNoteKind::CapacityUnpublished
                    && note.offering_ids.len() == 3)
        );
    }

    #[test]
    fn older_sections_point_to_the_newer_term() {
        let old = item(offering("1", "nthu", "114-2", None), "115-1");
        let notes = notes(&[old]);
        let newer = notes
            .iter()
            .find(|note| note.kind == CompareNoteKind::NewerTerm)
            .unwrap();
        assert_eq!(newer.terms, ["115-1"]);
        assert!(
            notes
                .iter()
                .any(|note| note.kind == CompareNoteKind::ScheduleUnknown)
        );
    }
}

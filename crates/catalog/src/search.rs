use serde_json::{Value, json};
use sqlx::{FromRow, PgConnection, PgPool};

use crate::{Filters, OFFERINGS, Offering, SearchPage, SearchSort, like_literal};

const FILTERS: &str = "WHERE offering.active AND ($1::text IS NULL OR offering.school = $1)
    AND ($2::text IS NULL OR offering.term = $2)
    AND ($3::text IS NULL OR offering.department = $3)
    AND ($6::jsonb IS NULL OR offering.schedule @> $6)
    AND ($7::float8 IS NULL OR offering.credits::float8 = $7)
    AND (NOT $8::boolean OR offering.capacity > offering.enrolled)
    AND ($9::text IS NULL OR offering.instructors @> ARRAY[$9::text])";

#[derive(Clone, Copy, Debug, Default)]
pub struct SearchOptions<'a> {
    pub sort: SearchSort,
    pub offset: i64,
    pub day: Option<u8>,
    pub period: Option<&'a str>,
    pub credits: Option<f64>,
    pub open_seats: bool,
    pub instructor: Option<&'a str>,
}

impl SearchOptions<'_> {
    /// A single object in the containment predicate keeps both constraints on the same meeting.
    fn schedule_filter(&self) -> Option<Value> {
        match (self.day, self.period) {
            (Some(day), Some(period)) => Some(json!([{"day": day, "periods": [period]}])),
            (Some(day), None) => Some(json!([{"day": day}])),
            (None, Some(period)) => Some(json!([{"periods": [period]}])),
            (None, None) => None,
        }
    }
}

const MATCHES: &str = "AND (lower(offering.title) LIKE '%' || lower($4) || '%'
    OR lower(offering.title_en) LIKE '%' || lower($4) || '%'
    OR lower(offering.department) LIKE '%' || lower($4) || '%'
    OR lower(offering.course_code) LIKE lower($4) || '%'
    OR unicourse_instructor_text(offering.instructors) LIKE '%' || lower($4) || '%')";

const SHORT_MATCH: &str = "AND unicourse_search_short(lower(offering.course_code), lower(offering.title),
    lower(offering.title_en), lower(offering.department), unicourse_instructor_text(offering.instructors))
    @> ARRAY[left(lower($5), 2)] AND $4::text <> ''";

const PRIORITY: &str = "CASE
    WHEN lower(offering.course_code) = lower($5) THEN 0
    WHEN lower(offering.title) = lower($5) OR lower(offering.title_en) = lower($5) THEN 1
    WHEN lower(offering.title) LIKE lower($4) || '%' OR lower(offering.title_en) LIKE lower($4) || '%' THEN 2
    WHEN lower(offering.title) LIKE '%' || lower($4) || '%' OR lower(offering.title_en) LIKE '%' || lower($4) || '%' THEN 3
    WHEN lower(offering.course_code) LIKE lower($4) || '%' THEN 4
    ELSE 5 END";

const SIMILARITY: &str = "CASE WHEN priority = 3 THEN greatest(
    CASE WHEN lower(offering.title) LIKE '%' || lower($4) || '%' THEN word_similarity(lower($5), lower(offering.title)) END,
    CASE WHEN lower(offering.title_en) LIKE '%' || lower($4) || '%' THEN word_similarity(lower($5), lower(offering.title_en)) END
    ) ELSE 0 END";

/// Short queries match directly on indexed grams. Longer queries without a usable trigram
/// use a two-character prefilter but still recheck the complete literal match.
fn match_predicates(query: &str) -> (&'static str, &'static str) {
    if query.is_empty() {
        ("AND $4::text = '' AND $5::text = ''", "")
    } else if query.chars().count() <= 2 {
        (SHORT_MATCH, "")
    } else if query
        .split(|character: char| !character.is_alphanumeric())
        .all(|word| word.chars().count() < 3)
    {
        (SHORT_MATCH, MATCHES)
    } else {
        ("AND $5::text <> ''", MATCHES)
    }
}

/// Up to 50 active offerings in the same relevance order as the paginated search.
pub async fn search(
    pool: &PgPool,
    query: &str,
    filters: &Filters<'_>,
) -> Result<Vec<Offering>, sqlx::Error> {
    let mut connection = pool.acquire().await?;
    Ok(search_rows(
        &mut connection,
        query,
        filters,
        &SearchOptions::default(),
        false,
    )
    .await?
    .into_iter()
    .map(|hit| hit.course)
    .collect())
}

#[derive(FromRow)]
struct SearchHit {
    total: Option<i64>,
    seat_scale: Option<i32>,
    #[sqlx(flatten)]
    course: Offering,
}

async fn search_rows(
    connection: &mut PgConnection,
    query: &str,
    filters: &Filters<'_>,
    options: &SearchOptions<'_>,
    with_total: bool,
) -> Result<Vec<SearchHit>, sqlx::Error> {
    let (prefilter, matches) = match_predicates(query);
    let totals = if with_total {
        "count(*) OVER () AS total,
         max(greatest(offering.enrolled, nullif(offering.capacity, 0))) OVER () AS seat_scale"
    } else {
        "NULL::bigint AS total, NULL::integer AS seat_scale"
    };
    let (priority, similarity) = if query.is_empty() {
        ("0", "0")
    } else {
        (PRIORITY, SIMILARITY)
    };
    let sort_prefix = match options.sort {
        SearchSort::Relevance => "",
        SearchSort::Enrolled => "enrolled DESC NULLS LAST,",
        SearchSort::Title => "title,",
    };
    let statement = format!(
        "WITH page AS MATERIALIZED (
             SELECT offering.id, offering.term, offering.enrolled, offering.title, offering.school,
                 priority, {similarity} AS similarity, {totals}
             FROM offerings AS offering CROSS JOIN LATERAL (VALUES ({priority})) AS rank(priority)
             {FILTERS} {prefilter} {matches}
             ORDER BY {sort_prefix} priority, similarity DESC, term DESC, enrolled DESC NULLS LAST,
                 title, school, id
             LIMIT 50 OFFSET $10
         ), ordered_page AS (
             SELECT id, total, seat_scale, row_number() OVER (ORDER BY {sort_prefix} priority, similarity DESC,
                 term DESC, enrolled DESC NULLS LAST, title, school, id) AS position FROM page
         )
         SELECT ordered_page.total, ordered_page.seat_scale, details.* FROM ordered_page
         CROSS JOIN LATERAL ({OFFERINGS} WHERE offering.id = ordered_page.id) AS details
         ORDER BY ordered_page.position"
    );
    sqlx::query_as(&statement)
        .persistent(false)
        .bind(filters.school)
        .bind(filters.term)
        .bind(filters.department)
        .bind(like_literal(query))
        .bind(query)
        .bind(options.schedule_filter())
        .bind(options.credits)
        .bind(options.open_seats)
        .bind(options.instructor)
        .bind(options.offset)
        .fetch_all(connection)
        .await
}

/// Search matches and their total from the same database snapshot, even if the page is empty.
pub async fn search_page(
    pool: &PgPool,
    query: &str,
    filters: &Filters<'_>,
    options: &SearchOptions<'_>,
) -> Result<SearchPage, sqlx::Error> {
    let offset = options.offset;
    let mut transaction = pool
        .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .await?;
    let hits = search_rows(&mut transaction, query, filters, options, !query.is_empty()).await?;
    let (total, seat_scale) = match hits
        .first()
        .and_then(|hit| Some((hit.total?, hit.seat_scale)))
    {
        Some(summary) => summary,
        None if offset == 0 && hits.is_empty() => (0, None),
        None => {
            let (prefilter, matches) = match_predicates(query);
            sqlx::query_as(&format!(
                "SELECT count(*), max(greatest(offering.enrolled, nullif(offering.capacity, 0)))
                 FROM offerings AS offering {FILTERS} {prefilter} {matches}"
            ))
            .persistent(false)
            .bind(filters.school)
            .bind(filters.term)
            .bind(filters.department)
            .bind(like_literal(query))
            .bind(query)
            .bind(options.schedule_filter())
            .bind(options.credits)
            .bind(options.open_seats)
            .bind(options.instructor)
            .fetch_one(&mut *transaction)
            .await?
        }
    };
    transaction.commit().await?;
    Ok(SearchPage {
        total,
        seat_scale,
        offset,
        courses: hits.into_iter().map(|hit| hit.course).collect(),
    })
}

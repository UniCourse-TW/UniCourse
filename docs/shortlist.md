# 候選清單與並排比較

查課流程的最後一步：把幾個班次存下來，之後回來並排比較。第一輪只做收藏與比較，不做排課、衝堂引擎或課表匯出。

## 兩種身份

| 身份 | 鍵 | 在比較裡代表 |
| --- | --- | --- |
| 班次（offering） | `offerings.id`，即 `(school, term, sourceId)` | 某學期的一個班：教師、時間地點、學分、必選修、該班修課人數與名額 |
| 課程（course） | `(school, courseCode)` | 同校同課號的所有已匯入學期：開課期數、歷年修課人數與名額、站內評價、外站文章 |

候選清單存的是**班次**。課程層的資料一律由班次的 `(school, course_code)` 推得，不另外存；評分本來就屬於課程（`ratings` 以課號為鍵）。班次不會被 ingest 刪除（只會變成 inactive），所以收藏的舊班次仍可讀，比較頁會提示「這門課在較新學期有班次」。

## 存放位置

- **登入**：`saved_offerings (user_id, offering_id, created_at)`，最多 50 個（API 端在使用者列上加鎖檢查）。換裝置登入即看得到。
- **未登入**：網頁伺服器把班次 ID 寫在 `uc_shortlist` Cookie（HttpOnly、SameSite=Lax、一年、最多 50 個、新到舊），伺服器不保存。所以 SSR 頁面不需 JavaScript 就能顯示清單與每個「加入候選」按鈕的狀態。介面明示「存在這個瀏覽器（未登入）」。
- **登入後還有瀏覽器清單**：不自動合併。候選清單頁顯示「這個瀏覽器還有 N 班」，使用者選「存到帳號」（`POST /api/me/saved`，舊到新匯入、略過已存在與不存在的 ID、到上限為止）或「清除」。

## API

| 方法與路徑 | 說明 |
| --- | --- |
| `GET /api/compare?ids=1,2,3` | 公開。1–50 個班次 ID（依顯示順序，去重，不存在的略過）。每個項目含 `offering`、`seats`（名額 0 視為未公布、滿額率）、`course`（期數、首末學期、班數、歷年修課與名額合計及各有幾期公布、逐期序列、最新開課學期與該期一個班次）、`ratings`（站內評分統計）與 `external`（該校是否有收錄看板、各來源篇數、提到本班教師的篇數）。另附 `notes`。 |
| `GET /api/me/saved` | 登入。收藏的班次 ID，新到舊，含 `limit`。 |
| `PUT /api/me/saved/{offeringId}` | 登入。冪等；不存在的班次 404；已滿 409 `shortlist_full`。 |
| `DELETE /api/me/saved/{offeringId}` | 登入。冪等，204。 |
| `POST /api/me/saved` | 登入。`{ offeringIds }` 最多 50 個，合併瀏覽器清單；回傳 `added`、`unknown`、`overLimit` 與新的清單。 |

### 口徑註記（`notes`，規則在 `crates/catalog/src/compare.rs`）

| kind | 何時出現 |
| --- | --- |
| `different_terms` | 比較的班次學期不同：人數是各學期匯入當時的數字 |
| `different_schools` | 跨校：節次、學分與人數統計方式不同 |
| `enrollment_unpublished` / `capacity_unpublished` | 這些班次沒有公布修課人數／名額（名額 0 視為未公布） |
| `history_partial` | 歷年累計只加總有公布人數的學期 |
| `schedule_overlap` | 同校同學期、同一天同一節次（只是提示，不是衝堂引擎） |
| `schedule_unknown` | 沒有結構化時段，無法檢查重疊 |
| `withdrawn` / `newer_term` / `demo` | 已下架／課程有較新學期的班次／示範資料 |

## 網頁

- 搜尋結果（桌機表格最右欄、手機卡片右上）、課程頁標題區都有「加入候選」按鈕；表單 POST 到 `/shortlist?/add|remove`，有 JavaScript 時原地更新（只重跑 layout 的 `app:shortlist`，不重抓搜尋結果）並以通知列回報，移除可「復原」。
- 導覽列「候選」顯示數量。`/shortlist` 依學期分組列出，勾選 2–4 班到 `/shortlist/compare?ids=a.b.c`。比較頁桌機為表格（欄＝班次 A–D，列分「班次／這門課的歷年資料／評價來源」三組，全部相同的列標「全部相同」），手機改為逐項列出，相同的項目只顯示一次，並有固定在上方的 A–D 圖例。缺資料一律寫出「未公布」與原因，不留白。
- 「回到搜尋結果」：離開搜尋結果時把完整網址（條件與頁碼）、捲動位置與點開的班次存在這個分頁的 sessionStorage；課程頁、候選清單與比較頁顯示連結，回去後恢復捲動位置並把焦點放回剛才點開的結果。瀏覽器返回鍵則由 SvelteKit 自己恢復位置。

## UI 驗收用的固定資料與畫面

- `node scripts/ui-shortlist-fixtures.mjs` 產生合成的三校多學期資料（`snapshots/ui-shortlist/`，git 忽略，全部 `isDemo: true`、教師名皆為虛構），用 `unicourse-ingest` 匯入**本機**資料庫。不要匯入正式 DB。
- `node scripts/ui-shortlist-shots.mjs --base … --api … --out docs/ui-climb/shots/<round> [--down <API 不可用的網頁>]` 依固定清單擷取搜尋、篩選、分頁閱讀位置、空結果、無效條件、載入中、大字體、課程頁、教師頁、候選清單（空／未登入／登入）、比較（含大字體）與 API 不可用狀態，手機 390 px 與桌機 1280 px、淺色與深色。

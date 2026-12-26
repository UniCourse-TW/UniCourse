# 候選清單與並排比較

可從查課結果收藏班次，之後回來並排比較。清大及陽明交大的班次也能用來排課、檢查衝堂及匯出行事曆。

## 兩種身份

| 身份 | 鍵 | 在比較裡代表 |
| --- | --- | --- |
| 班次（offering） | `offerings.id`，即 `(school, term, sourceId)` | 某學期的一個班：教師、時間地點、學分、必選修、該班修課人數與名額 |
| 課程（course） | `(school, courseCode)` | 同校同課號的所有已匯入學期：開課期數、歷年修課人數與名額、站內評價、外站文章 |

候選清單存的是**班次**。課程層的資料一律由班次的 `(school, course_code)` 推得，不另外存；評分本來就屬於課程（`ratings` 以課號為鍵）。班次不會被 ingest 刪除（只會變成 inactive），所以收藏的舊班次仍可讀，比較頁會提示「這門課在較新學期有班次」。

## 存放位置

- **登入**：`saved_offerings (user_id, offering_id, created_at)`，最多 50 個（API 端在使用者列上加鎖檢查）。換裝置登入即看得到。
- **未登入**：網頁伺服器把班次 ID 寫在 `uc_shortlist` Cookie（HttpOnly、SameSite=Lax、一年、最多 50 個、新到舊），伺服器不保存。所以 SSR 頁面不需 JavaScript 就能顯示清單與每個「加入候選」按鈕的狀態。介面明示「存在這個瀏覽器（未登入）」。
- **登入後還有瀏覽器清單**：不自動合併。候選清單頁顯示「這個瀏覽器還有 N 班」，先列出班次，存入前核對登入帳號和待匯入的班次 ID。`POST /api/me/saved` 由舊到新匯入到上限為止。找不到、超出上限或另頁剛加入而未列出的班次仍保留在這個瀏覽器。清除前須再次確認，只清除列出的本機待匯入班次，帳號清單不變。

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
- 手機上的長清單優先顯示精簡列，切換後會沿用分頁內的偏好。已加入的班次下方可直接看候選清單。從候選返回搜尋時會定位上次操作的班次，螢幕尺寸改變後仍以班次編號定位。
- 比較頁按星期對齊同一天的班次。已核實的鐘點保留每節起訖與中間休息，未核實的跨校班次保留原節次。選取排課學期時，排課使用候選清單內該學期仍在開課的清大及陽明交大班次。比較頁前往排課時另帶原本比較的班次順序與差異模式，供返回使用。
- 導覽列「候選」顯示數量。`/shortlist` 依學期分組列出，勾選 2–4 班到 `/shortlist/compare?ids=a.b.c`。比較頁桌機為表格（欄＝班次 A–D，列分「班次／這門課的歷年資料／評價來源」三組，全部相同的列標「全部相同」），手機改為逐項列出，相同的項目只顯示一次，並有固定在上方的 A–D 圖例。缺資料一律寫出「未公布」與原因，不留白。
- 「回到搜尋結果」：離開搜尋結果時把完整網址（條件與頁碼）、捲動位置與點開的班次存在這個分頁的 sessionStorage；課程頁、候選清單與比較頁顯示連結，回去後恢復捲動位置並把焦點放回剛才點開的結果。瀏覽器返回鍵則由 SvelteKit 自己恢復位置。新分頁開啟本機清單時，可從既有離線副本接續最近有該候選的搜尋，定位至清單中第一個相符的班次。
- 比較頁可切換「只看差異」。同一清單只有 2–4 班、最新學期只有一班時，可直接跨學期比較全部班次。四班以上可切換精簡顯示，保留勾選、教師、時段與人數。按「回候選清單換班」時，依目前比較組合勾選已儲存的班次，可恢復預選。勾滿四班後再勾一班，可當場指定換掉哪班。排除比較欄不會刪除候選。開啟分享網址不會自動加入候選。
- 跨校比較保留原節次，另列清大、陽明交大 115 學年度一般學期的[每節鐘點](planner-sources.md)。休息時間分開顯示，未核對的節次另行標示。跨校通勤和日期仍由智慧排課核對。
- 課程與比較頁遇到服務中斷時，依網址中的班次 ID 對照此瀏覽器先前的搜尋摘要和仍在清單中的班次。副本標出讀取時間，缺少的班次另行列出，不把舊資料當作即時數字。

## UI 驗收用的固定資料與畫面

- `node scripts/ui-shortlist-fixtures.mjs` 產生合成的三校多學期資料（`snapshots/ui-shortlist/`，git 忽略，全部 `isDemo: true`、教師名皆為虛構），用 `unicourse-ingest` 匯入**本機**資料庫。不要匯入正式 DB。
- `node scripts/ui-shortlist-shots.mjs --base … --api … --out docs/ui-climb/shots/<round> [--down <API 不可用的網頁>]` 依固定清單擷取搜尋、篩選、分頁閱讀位置、空結果、無效條件、載入中、大字體、課程頁、教師頁、候選清單（空／未登入／登入）、比較（含大字體）與 API 不可用狀態，手機 390 px 與桌機 1280 px、淺色與深色。

## 智慧排課

`/shortlist/plan` 只列出仍在開課的清大、陽明交大班次。選同學期的班次，勾「必留」指定一定要選的班次，其餘納入的班次由系統取捨。比較頁沿用同校節次提示，雙校排課另依[真實鐘點與校曆](planner-sources.md)檢查，詳見[求解規則與限制](planner-solver.md)。

瀏覽器只在當前分頁的 sessionStorage 暫存帳號名稱（若已登入）、學期、班次 ID、設定與選中的方案 ID 集合。重新整理會重新取得候選清單，同一組班次才會自動重算。更換帳號或登出後清除先前帳號的排課設定。計算只傳班次 ID 與條件，經由網站的 `POST /shortlist/plan/solve` 呼叫公開的 `POST /api/planner`，不轉送登入憑證。伺服器不保存排課設定或結果。

以下為請求範例。請用當前目錄的班次 ID 取代範例值。

```json
{
  "offeringIds": ["123", "456", "789"],
  "requiredIds": ["123"],
  "minCredits": 3,
  "maxCredits": 9,
  "unavailable": [{"day": 5, "start": 0, "end": 1440}, {"day": 3, "start": 720, "end": 1080}],
  "avoidEarly": true,
  "travelMinutes": 30
}
```

- 班次 ID 為不重複的正整數字串，限 1–50 班。必留班次為其中不重複的子集。學分範圍 0–60，最多兩位小數。移動緩衝 0–240 分鐘。不可上課時段最多 32 段，週一至日為 1–7，起訖為午夜起算的分鐘數，跨日請拆成兩段。
- API 以一次查詢讀取班次。無效、下架、不同學期或其他學校回 400。每個 API 程序最多同時執行兩次求解，忙碌時回 429。無解仍回 200，請檢查 `complete`、`plans` 與 `reasons`。完整型別見 [OpenAPI](../openapi.json)。
- `candidates` 為已換算的時段與警告，`plans` 列出所選班次、總學分、分數與理由。若已證實無解且降低最低學分可行，`suggestedMinCredits` 會提供可重排的門檻。若 `uncertain` 為真，只能說已知時段符合條件。若班次只有單次停課待核對，`partialDates` 為真，已知每週時段仍照常計分。下載在瀏覽器完成，每個有確定日期的節次各一個 Asia/Taipei 事件，沒有可匯出的事件時停用下載。

### 本機驗證

在獨立測試資料庫執行 `just db`、`just check`。多個工作區並行時可指定獨立的 `COMPOSE_PROJECT_NAME`、`POSTGRES_PORT`、對應的 `DATABASE_URL`、`API_BIND`、`API_ORIGIN`、`E2E_PORT` 與 `E2E_DOWN_PORT`。預設值仍供 CI 使用。

- `cargo test --locked -p unicourse-api --test stage2 planner_ -- --nocapture` 會在 SQLx 專用測試資料庫匯入 [16 班合成快照](../fixtures/planner)，驗證必留、18–21 學分、週五全空、週三 12:00–18:00 保留、避早八與 30 分鐘通勤。此案例含同課多班、同日多段、未知節次、單雙週和跨校緊接。勿將這組快照覆蓋到正式資料庫或日常開發的完整快照。
- `just test-e2e` 使用一般 `just seed` 合成資料，手機與桌機會操作排課、切換學期與方案、重新整理、下載 ICS，再用 ical.js 解析日期、時區、事件數和假日。
- 在另一個只含上述 16 班快照的本機資料庫啟動 API 與網站後，執行 `node scripts/planner-smoke.mjs http://127.0.0.1:<web-port>`。腳本以訪客身分從查課結果取班次 ID，檢查候選比較、排課和 ICS 每一筆的日期與起訖。正式站使用 `node scripts/planner-smoke.mjs https://unicourse.observe.tw --public`，只讀取公開課程並用暫時的瀏覽器清單驗證，不執行匯入。

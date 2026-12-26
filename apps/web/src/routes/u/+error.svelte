<script lang="ts">
  import { page } from '$app/state';
  import ErrorPage from '$lib/error-page.svelte';
</script>

<ErrorPage
  status={page.status}
  message={page.status === 503 ? undefined : page.error?.message}
  retryHref={`${page.url.pathname}${page.url.search}`}
  {...page.status === 404
    ? {
        title: '找不到這位使用者',
        description: '請確認帳號拼法，或從論壇文章的署名開啟個人頁。',
        primary: { href: '/forum', label: '逛逛論壇' },
        secondary: { href: '/', label: '回首頁' }
      }
    : page.status === 503
      ? {
          title: '暫時無法讀取個人頁',
          description: '目前無法顯示公開資料與發文紀錄。請稍後重試。',
          secondary: { href: '/forum', label: '逛逛論壇' }
        }
      : { secondary: { href: '/forum', label: '逛逛論壇' } }}
/>

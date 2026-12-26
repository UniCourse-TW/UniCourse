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
        title: '找不到這篇文章',
        description: '可能已被刪除，或網址有誤。',
        primary: { href: '/forum', label: '回論壇' },
        secondary: { href: '/', label: '回首頁' }
      }
    : page.status === 503
      ? {
          title: page.params.id ? '暫時無法讀取這篇文章與回覆' : '暫時無法讀取論壇文章',
          description: page.params.id ? '目前無法確認文章狀態。請稍後重試，或先回論壇。' : '請稍後重試，原來的篩選條件會保留。',
          secondary: page.params.id ? { href: '/forum', label: '回論壇' } : { href: '/', label: '回首頁' }
        }
      : { secondary: { href: '/forum', label: '回論壇' } }}
/>

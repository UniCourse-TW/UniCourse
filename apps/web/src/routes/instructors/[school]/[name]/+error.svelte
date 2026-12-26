<script lang="ts">
  import { page } from '$app/state';
  import ErrorPage from '$lib/error-page.svelte';
  import { schoolHref } from '$lib/overview-paths';

  const notFound = $derived(page.status === 404);
  const name = $derived(page.params.name ?? '');
  const school = $derived(page.params.school ?? '');
  const retryHref = $derived(page.url.pathname + page.url.search);
  const search = $derived({
    href: `/?${new URLSearchParams({ school, term: 'all', q: name })}`,
    label: '用教師名搜尋課程（限本校）'
  });
</script>

<ErrorPage
  status={page.status}
  message={page.error?.message}
  title={notFound ? '找不到這位教師' : '暫時無法顯示教師資料'}
  description={notFound ? '姓名可能寫法不同，或這位教師的課程尚未收錄。試試用姓名的一部分搜尋。' : undefined}
  search={notFound}
  query={name}
  secondary={{ href: schoolHref(school), label: '回學校頁' }}
  also={notFound ? [search, { href: retryHref, label: '重試' }] : [search]}
  {retryHref}
/>

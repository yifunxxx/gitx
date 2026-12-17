import { afterEach, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { commitNotice, describeGitPaths } from "./gitOperationNotices";

afterEach(() => { i18n.global.locale.value = 'en'; });

it('describes affected files with a name or a localized count, never a bare number', () => {
  expect(describeGitPaths([])).toBeUndefined();
  expect(describeGitPaths(['src/a.txt','src/a.txt'])).toBe('src/a.txt');
  expect(describeGitPaths(['a.txt','b.txt'])).toBe('2 files');
  i18n.global.locale.value = 'zh-CN';
  expect(describeGitPaths(['a.txt','b.txt'])).toBe('2 个文件');
});

it('identifies the new or amended commit even when a successful command has a follow-up warning', () => {
  const result = { sha: '123456789', subject: 'Update two files', amended: false, warning: null };
  expect(commitNotice(result)).toMatchObject({ title: 'Changes committed', description: 'Update two files · 1234567', tone: 'success' });
  i18n.global.locale.value = 'zh-CN';
  expect(commitNotice({ ...result, amended: true, warning: 'Restore the index manually' })).toMatchObject({
    title: '已修订提交', description: 'Update two files · 1234567\nRestore the index manually', tone: 'warning', persistent: true,
  });
});

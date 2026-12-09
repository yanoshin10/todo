'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../js/todo-core.js');

/** テスト用の TODO を作る。 */
function todo(overrides = {}) {
  return { id: 'id-1', title: 'タスク', completed: false, dueDate: null, createdAt: 0, ...overrides };
}

// ------------------------------------------------------------ 追加

test('addTodo: 前後の空白を除いたタイトルで先頭に追加する', () => {
  const existing = [todo({ id: 'old' })];
  const next = Core.addTodo(existing, '  牛乳を買う  ', { id: 'new', now: 123 });
  assert.deepEqual(next, [
    { id: 'new', title: '牛乳を買う', completed: false, dueDate: null, createdAt: 123 },
    existing[0],
  ]);
  assert.equal(existing.length, 1, '元の配列は変更しない');
});

test('addTodo: 空や空白だけのタイトルは追加せず、同じ配列を返す', () => {
  const todos = [todo()];
  assert.equal(Core.addTodo(todos, ''), todos);
  assert.equal(Core.addTodo(todos, ' 　\n\t'), todos); // 全角スペースも空白扱い
  assert.equal(Core.addTodo(todos, undefined), todos);
});

test('addTodo: 期限は正しい YYYY-MM-DD だけを受け付ける', () => {
  const dueOf = (dueDate) => Core.addTodo([], 'x', { dueDate })[0].dueDate;
  assert.equal(dueOf('2026-12-24'), '2026-12-24');
  assert.equal(dueOf('2028-02-29'), '2028-02-29'); // うるう年
  assert.equal(dueOf('2026-02-29'), null);
  assert.equal(dueOf('2026-13-01'), null);
  assert.equal(dueOf('2026/12/24'), null);
  assert.equal(dueOf(''), null);
  assert.equal(dueOf(undefined), null);
});

test('addTodo: ID を指定しなければ重複しない ID を振る', () => {
  const todos = Core.addTodo(Core.addTodo([], 'a'), 'b');
  assert.equal(typeof todos[0].id, 'string');
  assert.notEqual(todos[0].id, todos[1].id);
});

// ------------------------------------------------------------ 更新・削除

test('toggleTodo: 完了状態を反転し、ほかの要素はそのまま使い回す', () => {
  const a = todo({ id: 'a' });
  const b = todo({ id: 'b' });
  const next = Core.toggleTodo([a, b], 'a');
  assert.equal(next[0].completed, true);
  assert.equal(next[1], b);
  assert.equal(a.completed, false, '元の要素は変更しない');
  assert.equal(Core.toggleTodo(next, 'a')[0].completed, false);
});

test('toggleTodo: 存在しない ID なら同じ配列を返す', () => {
  const todos = [todo()];
  assert.equal(Core.toggleTodo(todos, 'missing'), todos);
});

test('updateTodo: タイトルと期限を更新する', () => {
  const next = Core.updateTodo([todo()], 'id-1', { title: ' 新しい名前 ', dueDate: '2026-12-31' });
  assert.equal(next[0].title, '新しい名前');
  assert.equal(next[0].dueDate, '2026-12-31');
});

test('updateTodo: 空のタイトルは無視し、ほかの変更だけ反映する', () => {
  const todos = [todo({ dueDate: '2026-12-31' })];
  assert.equal(Core.updateTodo(todos, 'id-1', { title: '   ' }), todos);

  const next = Core.updateTodo(todos, 'id-1', { title: '', dueDate: '' });
  assert.equal(next[0].title, 'タスク');
  assert.equal(next[0].dueDate, null, '空の期限は「期限なし」になる');
});

test('updateTodo: 内容が変わらなければ同じ配列を返す', () => {
  const todos = [todo({ dueDate: '2026-12-31' })];
  assert.equal(Core.updateTodo(todos, 'id-1', { title: 'タスク', dueDate: '2026-12-31' }), todos);
  assert.equal(Core.updateTodo(todos, 'missing', { title: '別名' }), todos);
});

test('removeTodo: 指定した TODO を取り除く', () => {
  const todos = [todo({ id: 'a' }), todo({ id: 'b' })];
  assert.deepEqual(Core.removeTodo(todos, 'a').map((t) => t.id), ['b']);
  assert.equal(Core.removeTodo(todos, 'missing'), todos);
});

test('clearCompleted: 完了済みだけを取り除く', () => {
  const todos = [todo({ id: 'a', completed: true }), todo({ id: 'b' }), todo({ id: 'c', completed: true })];
  assert.deepEqual(Core.clearCompleted(todos).map((t) => t.id), ['b']);

  const active = [todo()];
  assert.equal(Core.clearCompleted(active), active);
});

// ------------------------------------------------------------ 表示・集計

test('filterTodos: フィルターで絞り込む（不明な値は「すべて」）', () => {
  const todos = [todo({ id: 'a', completed: true }), todo({ id: 'b' })];
  const ids = (filter) => Core.filterTodos(todos, filter).map((t) => t.id);
  assert.deepEqual(ids('all'), ['a', 'b']);
  assert.deepEqual(ids('active'), ['b']);
  assert.deepEqual(ids('completed'), ['a']);
  assert.deepEqual(ids('unknown'), ['a', 'b']);
});

test('normalizeFilter: 不明な値は all になる', () => {
  assert.equal(Core.normalizeFilter('active'), 'active');
  assert.equal(Core.normalizeFilter('completed'), 'completed');
  assert.equal(Core.normalizeFilter(null), 'all');
  assert.equal(Core.normalizeFilter('ALL'), 'all');
});

test('getStats: 件数を数える', () => {
  const todos = [todo({ completed: true }), todo(), todo()];
  assert.deepEqual(Core.getStats(todos), { total: 3, active: 2, completed: 1 });
  assert.deepEqual(Core.getStats([]), { total: 0, active: 0, completed: 0 });
});

// ------------------------------------------------------------ 日付

test('toDateKey: UTC ではなくローカル時刻の日付を使う', () => {
  assert.equal(Core.toDateKey(new Date(2026, 11, 6, 0, 30)), '2026-12-06');
  assert.equal(Core.toDateKey(new Date(2026, 11, 6, 23, 59)), '2026-12-06');
  assert.equal(Core.toDateKey(new Date(2027, 0, 1)), '2027-01-01');
});

test('daysBetween: 月・年・夏時間をまたいでも正しく数える', () => {
  assert.equal(Core.daysBetween('2026-12-06', '2026-12-07'), 1);
  assert.equal(Core.daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(Core.daysBetween('2026-03-07', '2026-03-09'), 2); // 米国の夏時間開始（3/8）をまたぐ
  assert.equal(Core.daysBetween('2026-12-06', '2026-12-01'), -5);
  assert.ok(Number.isNaN(Core.daysBetween('bad', '2026-12-01')));
});

test('getDueStatus: 期限の状態を判定する', () => {
  const today = '2026-12-06';
  assert.equal(Core.getDueStatus(todo(), today), null);
  assert.equal(Core.getDueStatus(todo({ dueDate: '2026-12-05' }), today), 'overdue');
  assert.equal(Core.getDueStatus(todo({ dueDate: '2026-12-06' }), today), 'today');
  assert.equal(Core.getDueStatus(todo({ dueDate: '2026-12-07' }), today), 'upcoming');
  assert.equal(Core.getDueStatus(todo({ dueDate: '2026-12-05', completed: true }), today), 'done');
});

test('formatDueDate: 近い日付は言葉で、それ以外は日付と曜日で表す', () => {
  const today = '2026-12-06'; // 日曜日
  assert.equal(Core.formatDueDate('2026-12-06', today), '今日');
  assert.equal(Core.formatDueDate('2026-12-07', today), '明日');
  assert.equal(Core.formatDueDate('2026-12-05', today), '昨日');
  assert.equal(Core.formatDueDate('2026-12-24', today), '12/24(木)');
  assert.equal(Core.formatDueDate('2026-01-04', today), '1/4(日)');
  assert.equal(Core.formatDueDate('2027-01-04', today), '2027/1/4(月)');
  assert.equal(Core.formatDueDate('bad', today), '');
});

// ------------------------------------------------------------ 保存形式

test('serialize / deserialize: 保存して読み込むと元に戻る', () => {
  const todos = [
    todo({ id: 'a', title: '牛乳を買う', dueDate: '2026-12-24', createdAt: 1 }),
    todo({ id: 'b', title: '"引用符" と <タグ>', completed: true, createdAt: 2 }),
  ];
  assert.deepEqual(Core.deserialize(Core.serialize(todos)), todos);
});

test('deserialize: 壊れたデータや不正な要素を取り除く', () => {
  assert.deepEqual(Core.deserialize(null), []);
  assert.deepEqual(Core.deserialize(''), []);
  assert.deepEqual(Core.deserialize('{not json'), []);
  assert.deepEqual(Core.deserialize('{"id":"a","title":"配列ではない"}'), []);

  const json = JSON.stringify([
    { id: 'a', title: ' OK ', completed: true, dueDate: '2026-12-24', createdAt: 1 },
    { id: 'b', title: '   ' },
    { title: 'ID なし' },
    { id: 'a', title: 'ID が重複' },
    { id: 'c', title: '型が違う', completed: 'yes', dueDate: '12/24', createdAt: 'x' },
    null,
    'text',
  ]);
  assert.deepEqual(Core.deserialize(json), [
    { id: 'a', title: 'OK', completed: true, dueDate: '2026-12-24', createdAt: 1 },
    { id: 'c', title: '型が違う', completed: false, dueDate: null, createdAt: 0 },
  ]);
});

test('reuseUnchanged: 内容が同じ要素は以前のオブジェクトを使い回す', () => {
  const a = todo({ id: 'a' });
  const b = todo({ id: 'b' });
  const incoming = [{ ...a }, { ...b, title: '変更あり' }, todo({ id: 'c' })];
  const result = Core.reuseUnchanged([a, b], incoming);
  assert.equal(result[0], a);
  assert.equal(result[1], incoming[1]);
  assert.equal(result[2], incoming[2]);
});

// Quick checks of the Dashboard numbers. Run: node tests/test_dashboard.cjs
const assert = require('node:assert');
const d = require('../src/dashboard.cjs');
const post = (sentiment, timestamp, extra = {}) => ({ sentiment, sentiment_score: 0, timestamp, platform: 'twitter', text: '', hashtags: [], ...extra });
const sum = groups => groups.reduce((n, [, c]) => n + c.Negative + c.Neutral + c.Positive, 0);

// Days without posts are kept, unreadable dates are left out
let t = d.overTime([post('Positive', '2025-01-30 10:00:00'), post('Negative', '2025-02-02 23:00:00'), post('Neutral', 'yesterday'), post('Neutral', null)]);
assert.deepStrictEqual([t.unit, t.groups.map(g => g[0])], ['day', ['2025-01-30', '2025-01-31', '2025-02-01', '2025-02-02']]);
assert.strictEqual(sum(t.groups), 2);
// A start on the 31st must not skip February
t = d.overTime([post('Positive', '2025-01-31 10:00:00'), post('Negative', '2025-04-15 10:00:00')]);
assert.deepStrictEqual([t.unit, t.groups.map(g => g[0])], ['month', ['2025-01', '2025-02', '2025-03', '2025-04']]);
t = d.overTime([post('Positive', '2010-12-31 10:00:00'), post('Negative', '2025-01-01 10:00:00')]);
assert.deepStrictEqual([t.unit, t.groups.length, sum(t.groups)], ['year', 16, 2]);
assert.deepStrictEqual(d.overTime([]).groups, []);

// Every score lands in a step, including both ends
const steps = d.scoreSteps([-1, -0.97, 0, 0.99, 1].map(sentiment_score => post('Neutral', null, { sentiment_score })));
assert.deepStrictEqual(steps.map(([, c]) => c.Neutral), [2, 0, 0, 0, 0, 1, 0, 0, 0, 2]);

assert.deepStrictEqual(d.words({ text: "@bob I don't love the Batería &amp; https://t.co/a pic.twitter.com/x1 #tag" }), ['love', 'batería']);
assert.strictEqual(d.byHour([post('Positive', '2025-01-01 05:00:00')])[5][1].Positive, 1);
assert.deepStrictEqual(d.engagement([post('Positive', null, { like_count: 4 }), post('Positive', null), post('Positive', null, { type: 'comment' })])[2], [2, 0, 0]);
assert.ok(d.graphs([post('Positive', null)]).every(([name, text, config]) => name && text && (config === null || config.type === 'bar')));
console.log('All dashboard checks passed');

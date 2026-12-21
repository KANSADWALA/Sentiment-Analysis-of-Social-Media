// Quick checks of the file import. Run: node tests/test_importer.cjs
const assert = require('node:assert');
const { readPosts, toPosts } = require('../src/importer.cjs');
const read = (data, name) => readPosts(typeof data === 'string' ? data : JSON.stringify(data), name).posts;
const one = (item, name) => { const posts = read([item], name); assert.strictEqual(posts.length, 1); return posts[0]; };
const has = (post, expected) => assert.deepStrictEqual(Object.fromEntries(Object.keys(expected).map(k => [k, post[k]])), expected);

// Twitter: this app's fields, Apify, API v1 (with a quoted tweet and a profile text) and API v2
has(one({ tweet_id: '1', tweet_text: 'Hi', tweet_like_count: 5, username: 'amy', date_time: '2025-04-03T00:00:00.000Z' }),
    { id: '1', text: 'Hi', platform: 'twitter', like_count: 5, username: 'amy', timestamp: '2025-04-03T00:00:00.000Z' });
has(one({ id: '2', url: 'https://x.com/a/status/2', fullText: 'Nice', createdAt: 'Wed Oct 10 20:19:24 +0000 2018', likeCount: 4, author: { userName: 'bob', description: 'bio' }, quote: { fullText: 'other' } }),
    { text: 'Nice', platform: 'twitter', like_count: 4, username: 'bob', timestamp: 'Wed Oct 10 20:19:24 +0000 2018' });
has(one({ id: 1050118621198921728, id_str: '1050118621198921728', text: 'Own', quoted_status: { full_text: 'Quoted' }, user: { screen_name: 'cat', description: 'bio', favourites_count: 999 }, favorite_count: 7, entities: { hashtags: [{ text: 'Sun' }] } }),
    { id: '1050118621198921728', text: 'Own', username: 'cat', like_count: 7, hashtags: ['Sun'], platform: 'twitter' });
has(read({ data: [{ id: '3', text: 'v2', created_at: '2025-01-01T00:00:00Z', public_metrics: { like_count: 9, retweet_count: 2, reply_count: 1 } }], includes: { users: [{ id: '8', name: 'N', description: 'bio' }] } })[0],
    { text: 'v2', like_count: 9, retweet_count: 2, reply_count: 1, platform: 'twitter' });
assert.strictEqual(read({ data: [{ id: '3', text: 'v2' }], includes: { users: [{ id: '8', description: 'bio' }] } }).length, 1);

// Instagram with comments and hidden likes, YouTube, Reddit, Facebook, TikTok
const insta = one({ shortCode: 's', caption: 'New #drop', ownerUsername: 'shop', likesCount: -1, commentsCount: 2, latestComments: [{ id: '9', text: 'Love it', ownerUsername: 'z' }] });
has(insta, { platform: 'instagram', username: 'shop', like_count: 0, reply_count: 2 });
has(insta.comments[0], { id: '9', text: 'Love it', username: 'z', platform: 'instagram' });
has(read({ items: [{ id: 'y', snippet: { topLevelComment: { snippet: { textDisplay: 'Great<br>video', authorDisplayName: 'Al', likeCount: 3, publishedAt: '2025-01-01T00:00:00Z' } } } }] })[0],
    { text: 'Great\nvideo', platform: 'youtube', username: 'Al', like_count: 3, timestamp: '2025-01-01T00:00:00Z' });
const reddit = read({ data: { children: [{ kind: 't3', data: { id: 'r', subreddit: 'phones', title: 'Bad phone', selftext: '', score: 5, author: 'b', created_utc: 1735689600 } }, { kind: 't1', data: { id: 'c', subreddit: 'phones', body: 'I agree', author: 'd' } }] } });
has(reddit[0], { text: 'Bad phone', platform: 'reddit', like_count: 5, timestamp: 1735689600 });
has(reddit[1], { text: 'I agree', platform: 'reddit', username: 'd' });
has(one({ id: 'f', message: 'Lovely', created_time: '2025-01-01T00:00:00+0000', from: { name: 'Eve' } }), { text: 'Lovely', platform: 'facebook', username: 'Eve' });
has(one({ id: 't', text: 'dance', diggCount: 12, shareCount: 3, commentCount: 1 }), { platform: 'tiktok', like_count: 12, retweet_count: 3 });

// CSV: quotes, line breaks, other separators, 1.2K, Unix time, platform column or file name
let csv = read('\uFEFFUser Name,Comment Text,Likes,Date\r\namy,"Hi, ""you""\nthere","1,234",1735689600\r\nbob,ok,1.2K,2025-01-01\r\n\r\n', 'youtube_export.csv');
assert.strictEqual(csv.length, 2);
has(csv[0], { username: 'amy', text: 'Hi, "you"\nthere', like_count: 1234, timestamp: 1735689600, platform: 'youtube' });
assert.strictEqual(csv[1].like_count, 1200);
has(read('platform;text\nLinkedIn;Bien, merci\nX;ok\nMyForum;hola')[0], { platform: 'linkedin', text: 'Bien, merci' });
assert.deepStrictEqual(read('platform;text\nLinkedIn;a\nX;b\nMyForum;c').map(p => p.platform), ['linkedin', 'twitter', 'myforum']);

// Equal texts in one file are separate posts, and the same file gives the same ids again
csv = read('text\nnice\nnice\n');
assert.strictEqual(new Set(csv.map(p => p.id)).size, 2);
assert.deepStrictEqual(read('text\nnice\nnice\n').map(p => p.id), csv.map(p => p.id));
// Long numbers that JavaScript rounds must not merge two tweets
assert.strictEqual(new Set(read('[{"id":1050118621198921728,"text":"a"},{"id":1050118621198921729,"text":"b"}]').map(p => p.id)).size, 2);

// This app's own export can be read back; JSON lines work; empty posts are counted, not guessed
assert.deepStrictEqual(read({ twitter: [{ id: '1', text: 'a' }], instagram: [{ id: '2', caption: 'b' }], other: [{ id: '3', text: 'c', platform: 'reddit' }] }).map(p => p.platform), ['twitter', 'instagram', 'reddit']);
assert.strictEqual(read('{"text":"a"}\n{"text":"b"}').length, 2);
assert.strictEqual(readPosts('[{"id":"1","text":"a"},{"id":"2","text":""}]').skipped, 1);
assert.ok(!JSON.stringify(insta).includes('original') && insta.original.shortCode === 's');
for (const [bad, message] of [['', /empty/], ['[{"a":1}]', /Fields found: a/], ['foo,bar\n1,2', /Columns in the first row: foo, bar/], ['{"a":', /Invalid JSON/], ['[]', /No post text/], ['text\n"open', /never closed/]]) {
    assert.throws(() => readPosts(bad), message);
}

// Database rows: the table name tells the platform, and the person can choose the text column
const table = [{ id: 7, note: 'Lovely', body: 'ignored', hashtags: 'sun,#sea' }, { id: 8, note: null }];
has(toPosts(table, { source: 'youtube_comments', textField: 'note' }).posts[0], { id: 7, text: 'Lovely', platform: 'youtube', hashtags: ['sun', 'sea'] });
assert.strictEqual(toPosts(table, { textField: 'note' }).skipped, 1);
assert.throws(() => toPosts([{ id: 1, note: null }], { textField: 'note' }), /no text in these rows/);
console.log('All import checks passed');

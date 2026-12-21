// Turns an exported file from any platform (JSON, JSON lines or CSV) into posts with one set of field names.

// Field names are compared without capitals, spaces and punctuation: full_text, fullText and "Full Text" are the same.
const plain = name => String(name).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Best name first. STRONG names hold the text of a post, WEAK ones only when a file has nothing better.
const STRONG = ['tweettext', 'fulltext', 'caption', 'textoriginal', 'textdisplay', 'text', 'selftext', 'body', 'message',
    'commenttext', 'comment', 'reviewtext', 'review', 'posttext', 'postcontent', 'content', 'tweet', 'post', 'statustext'];
const WEAK = ['title', 'description'];
const FIELDS = {
    username: ['username', 'ownerusername', 'screenname', 'authorusername', 'authordisplayname', 'authorname', 'author',
        'userhandle', 'handle', 'user', 'uniqueid', 'nickname', 'fromname', 'pagename', 'name'],
    timestamp: ['datetime', 'timestamp', 'createdat', 'createdtime', 'createdutc', 'publishedat', 'publishedtime',
        'createtimeiso', 'createtime', 'takenat', 'postedat', 'date', 'time'],
    like_count: ['likecount', 'tweetlikecount', 'likescount', 'likes', 'favoritecount', 'diggcount', 'upvotes', 'ups',
        'reactionscount', 'reactions'],
    retweet_count: ['retweetcount', 'tweetretweetcount', 'retweets', 'sharecount', 'sharescount', 'shares', 'reposts'],
    reply_count: ['replycount', 'tweetreplycount', 'totalreplycount', 'commentcount', 'commentscount', 'numcomments',
        'numberofcomments', 'replies', 'comments']
};
const IDS = ['idstr', 'id', 'tweetid', 'postid', 'commentid', 'cid', 'mediaid', 'shortcode', 'pk'];
const COMMENT_LISTS = ['comments', 'latestcomments', 'topcomments', 'replies'];
const PLATFORMS = {
    twitter: /(^|[/.])(twitter|x)\.com/, instagram: /instagram\.com/, facebook: /(facebook|fb)\.com/, youtube: /youtu(be\.com|\.be)/,
    reddit: /reddit\.com/, tiktok: /tiktok\.com/, linkedin: /linkedin\.com/, threads: /threads\.(net|com)/,
    telegram: /(^|[/.])t\.me/, bluesky: /bsky\.app/, mastodon: /mastodon\./, pinterest: /pinterest\./
};

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** All values of an item, the outer ones first: [{ key, value, depth }]. Lists are kept as one value. */
function fieldsOf(item) {
    const fields = [];
    let level = [item];
    for (let depth = 0; level.length && depth < 6; depth++) {
        const next = [];
        for (const object of level) {
            for (const [name, value] of Object.entries(object)) {
                if (isObject(value)) next.push(value);
                else if (value !== null && value !== undefined && value !== '') fields.push({ key: plain(name), value, depth });
            }
        }
        level = next;
    }
    return fields;
}

/** Outer fields win over nested ones (a quoted tweet, the profile text), then the order of names decides. */
function pick(fields, names, accept) {
    let best = null;
    for (const field of fields) {
        const rank = names.indexOf(field.key);
        if (rank < 0 || !accept(field.value)) continue;
        if (!best || field.depth < best.depth || (field.depth === best.depth && rank < best.rank)) best = { ...field, rank };
    }
    return best;
}

const isText = value => typeof value === 'string' && value.trim() !== '';
const isTextOrNumber = value => isText(value) || typeof value === 'number';

function toNumber(value) {
    if (typeof value === 'number') return value;
    const match = typeof value === 'string' && value.trim().match(/^(\d[\d,]*(?:\.\d+)?)\s*([km]?)$/i);
    return match ? Math.round(parseFloat(match[1].replace(/,/g, '')) * ({ k: 1e3, m: 1e6 }[match[2].toLowerCase()] || 1)) : null;
}

function findText(item, fields, names) {
    const found = pick(fields, names, isText);
    const title = pick(fields, ['title'], isText);
    // A Reddit post is a title with an optional text
    if (fields.some(f => f.key === 'subreddit') && title && (!found || found.key === 'selftext')) {
        return [title.value, found?.value].filter(Boolean).join('\n');
    }
    if (!found) return null;
    return found.value.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(a|p|b|i|em|strong|span|div)\b[^>]*>/gi, '').trim() || null;
}

function platformIn(text) {
    const name = plain(text);
    if (name === 'x' || name === 'tweets') return 'twitter';
    return Object.keys(PLATFORMS).find(p => name.includes(p)) || null;
}

function findPlatform(fields, hint) {
    const named = pick(fields, ['platform', 'socialmedia', 'socialnetwork', 'network'], isText);
    if (named) return platformIn(named.value) || named.value.trim().toLowerCase();
    if (hint) return hint;
    const url = pick(fields, ['url', 'tweeturl', 'posturl', 'permalink', 'permalinkurl', 'weburl', 'webvideourl', 'videourl', 'inputurl'], isText);
    const fromUrl = url && Object.keys(PLATFORMS).find(p => PLATFORMS[p].test(url.value.toLowerCase()));
    if (fromUrl) return fromUrl;
    const has = (...keys) => fields.some(f => keys.includes(f.key));
    if (has('subreddit')) return 'reddit';
    if (has('textdisplay', 'textoriginal')) return 'youtube';
    if (has('diggcount')) return 'tiktok';
    if (has('ownerusername', 'shortcode', 'caption')) return 'instagram';
    if (has('tweettext', 'tweetid', 'tweet', 'retweetcount', 'retweets', 'favoritecount', 'inreplytostatusid')) return 'twitter';
    if (has('message') && has('createdtime')) return 'facebook';
    if (has('text') && has('createdat')) return 'twitter'; // the plain shape of the Twitter API
    return 'other';
}

function toPost(item, names, hint) {
    const fields = fieldsOf(item);
    const text = findText(item, fields, names);
    if (!text) return null;
    const post = { text, platform: findPlatform(fields, hint) };

    const id = pick(fields, IDS, isTextOrNumber)?.value;
    // JavaScript rounds very long numbers, so two tweets could get the same id: such ids are not used
    if (id !== undefined && (typeof id === 'string' || Number.isSafeInteger(id))) post.id = id;

    for (const [field, options] of Object.entries(FIELDS)) {
        if (field.endsWith('_count')) {
            const found = pick(fields, options, value => toNumber(value) !== null);
            if (found) post[field] = Math.max(0, toNumber(found.value)); // Instagram uses -1 for hidden likes
        } else {
            const found = pick(fields, options, field === 'timestamp' ? isTextOrNumber : isText);
            if (found) post[field] = found.value;
        }
    }
    if (post.like_count === undefined && post.platform === 'reddit') {
        const score = pick(fields, ['score'], value => toNumber(value) !== null);
        if (score) post.like_count = toNumber(score.value);
    }
    if (typeof post.timestamp === 'string' && /^\d{10}(\d{3})?(\.\d+)?$/.test(post.timestamp)) post.timestamp = Number(post.timestamp);

    let tags = pick(fields, ['hashtags'], value => Array.isArray(value) || isText(value))?.value;
    if (typeof tags === 'string') tags = tags.split(/[\s,;]+/).map(tag => tag.replace(/^#/, '')).filter(Boolean); // this app's own table
    if (tags) post.hashtags = tags.map(t => isObject(t) ? t.text || t.name || t.tag : t).filter(isText);
    const comments = fields.filter(f => COMMENT_LISTS.includes(f.key) && Array.isArray(f.value))
        .flatMap(f => f.value).filter(isObject).map(c => toPost(c, STRONG, post.platform)).filter(Boolean);
    if (comments.length) post.comments = comments;

    // The untouched item, for Export Raw Data. Not enumerable, so it is not sent to the server.
    Object.defineProperty(post, 'original', { value: item });
    return post;
}

/** Every post in the data, however deep the list is nested. */
function collect(node, names, hint, posts, skipped) {
    if (Array.isArray(node)) {
        for (const item of node) {
            const post = isObject(item) ? toPost(item, names, hint) : null;
            if (post) posts.push(post);
            else if (item && typeof item === 'object') {
                const before = posts.length;
                collect(item, names, hint, posts, skipped);
                if (posts.length === before) skipped.count++;
            }
        }
    } else if (isObject(node)) {
        for (const [key, value] of Object.entries(node)) {
            if (value && typeof value === 'object') collect(value, names, platformIn(key) || hint, posts, skipped);
        }
    }
}

function parseCsv(text) {
    const firstLine = text.split(/\r?\n/, 1)[0];
    const separator = [',', ';', '\t', '|'].map(s => [firstLine.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1];
    const rows = [];
    let row = [], cell = '', quoted = false;
    const endRow = () => {
        row.push(cell);
        if (row.some(c => c.trim())) rows.push(row);
        row = []; cell = '';
    };
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c !== '"') cell += c;
            else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
        } else if (c === '"' && cell === '') quoted = true;
        else if (c === separator) { row.push(cell); cell = ''; }
        else if (c === '\n') endRow();
        else if (c !== '\r') cell += c;
    }
    endRow();
    if (quoted) throw new Error('The CSV file has a quotation mark that is never closed');
    const names = rows.shift().map(name => name.trim());
    return { names, items: rows.map(cells => Object.fromEntries(names.map((name, i) => [name || `column ${i + 1}`, cells[i] ?? '']))) };
}

function parseJson(text) {
    try {
        return JSON.parse(text);
    } catch (error) {
        const lines = text.split(/\r?\n/).filter(line => line.trim());
        try {
            if (lines.length < 2) throw error;
            return lines.map(line => JSON.parse(line));
        } catch {
            throw new Error(`Invalid JSON format: ${error.message}`);
        }
    }
}

/** Read a file. Returns { posts, skipped }, or throws an error that tells the person what to change. */
function readPosts(content, fileName = '') {
    const text = content.replace(/^\uFEFF/, '').trim();
    if (!text) throw new Error('The file is empty');
    let data, names;
    if (/^[[{]/.test(text)) data = parseJson(text);
    else ({ names, items: data } = parseCsv(text));
    return toPosts(data, { source: fileName, names });
}

/** Posts from parsed data. source: a file or table name that may tell the platform. textField: the field chosen by the person. */
function toPosts(data, { source = '', names, textField } = {}) {
    const posts = [];
    const skipped = { count: 0 };
    collect(data, textField ? [plain(textField)] : STRONG, null, posts, skipped);
    if (!posts.length && textField) throw new Error(`"${textField}" has no text in these rows. Choose another column.`);
    if (!posts.length) { skipped.count = 0; collect(data, WEAK, null, posts, skipped); }
    if (!posts.length && isObject(data)) posts.push(...[toPost(data, STRONG, null)].filter(Boolean));
    if (!posts.length) {
        const first = Array.isArray(data) ? data.find(isObject) : data;
        const found = (names || Object.keys(first || {})).slice(0, 15).map(n => n.slice(0, 30)).join(', ');
        throw new Error(`No post text found. Name the field or column with the text "text". ${names ? 'Columns in the first row' : 'Fields found'}: ${found || 'none'}`);
    }

    const fromName = platformIn(source);
    const copies = new Map();
    for (const post of posts) {
        if (post.platform === 'other' && fromName) post.platform = fromName;
        if (post.id !== undefined) continue;
        // Built from the content, so the same file imported twice gives the same ids; equal posts in one file stay apart
        const id = [post.platform, post.username || '', post.timestamp || '', post.text.slice(0, 60)].join('_');
        copies.set(id, (copies.get(id) || 0) + 1);
        post.id = copies.get(id) > 1 ? `${id}_${copies.get(id)}` : id;
    }
    return { posts, skipped: skipped.count };
}

module.exports = { readPosts, toPosts };

// Dashboard tab: summary numbers and graphs, all built from the analysis results.
const SENTIMENTS = ['Negative', 'Neutral', 'Positive'];
const COLORS = { Negative: '#dc3545', Neutral: '#ffc107', Positive: '#28a745' };

const STOPWORDS = new Set(`a about after again all also am an and any are as at be because been before being but by can
cant could did didnt do does doesnt doing dont down for from get gets getting go goes going gonna got had has have having he her
here him his how i id if ill im in into is isnt it its itll ive just know let like lol make me more most much my no not now of off on one
only or our out over own really rt said say see she should so some still such than that thats the their them then there these they
think this those to today too u up ur us very via want was wasnt way we well were what when where which while who why will with
wont would yes yet you your youre http https www com amp user
de la el en y que los las un una es por con para del se lo no su al mi me te tu si como mas pero o ya le nos muy este esta`.split(/\s+/));

const empty = () => ({ Negative: 0, Neutral: 0, Positive: 0 });

/** Sentiment counts for each key that keysOf(item) returns: Map(key -> {Negative, Neutral, Positive}). */
function countBy(items, keysOf) {
    const groups = new Map();
    for (const item of items) {
        for (const key of new Set(keysOf(item))) {
            if (!groups.has(key)) groups.set(key, empty());
            groups.get(key)[item.sentiment]++;
        }
    }
    return groups;
}

const total = counts => counts.Negative + counts.Neutral + counts.Positive;

function largest(groups, limit, minimum = 1) {
    return [...groups].filter(([, c]) => total(c) >= minimum).sort((a, b) => total(b[1]) - total(a[1])).slice(0, limit);
}

// The server sends 'YYYY-MM-DD HH:MM:SS' in UTC. Anything it could not read is skipped here.
const isDate = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:/.test(value);

/** Posts per day, month or year, depending on the time covered. Periods without posts are kept as zero. */
function overTime(items) {
    const dated = items.filter(i => isDate(i.timestamp));
    if (!dated.length) return { unit: 'day', groups: [] };
    const days = dated.map(i => i.timestamp.slice(0, 10)).sort();
    const first = new Date(days[0] + 'T00:00:00Z');
    const last = new Date(days[days.length - 1] + 'T00:00:00Z');
    const span = (last - first) / 864e5;
    const [unit, length] = span <= 62 ? ['day', 10] : span <= 5 * 366 ? ['month', 7] : ['year', 4];
    const counts = countBy(dated, i => [i.timestamp.slice(0, length)]);
    const groups = [];
    const end = days[days.length - 1].slice(0, length);
    if (unit !== 'day') first.setUTCDate(1); // otherwise 31 January + 1 month skips February
    for (let key = ''; key !== end;) {
        key = first.toISOString().slice(0, length);
        groups.push([key, counts.get(key) || empty()]);
        if (unit === 'day') first.setUTCDate(first.getUTCDate() + 1);
        else if (unit === 'month') first.setUTCMonth(first.getUTCMonth() + 1);
        else first.setUTCFullYear(first.getUTCFullYear() + 1);
    }
    return { unit, groups };
}

function byHour(items) {
    const counts = countBy(items.filter(i => isDate(i.timestamp)), i => [i.timestamp.slice(11, 13)]);
    if (!counts.size) return [];
    return Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0')).map(h => [h, counts.get(h) || empty()]);
}

/** Ten equal steps from -1 (very negative) to 1 (very positive). */
function scoreSteps(items) {
    const steps = Array.from({ length: 10 }, (_, n) => [`${((n - 5) / 5).toFixed(1)} to ${((n - 4) / 5).toFixed(1)}`, empty()]);
    for (const item of items) steps[Math.min(9, Math.max(0, Math.floor((item.sentiment_score + 1) * 5)))][1][item.sentiment]++;
    return steps;
}

function words(item) {
    return (item.text || '').toLowerCase().replace(/https?:\/\/\S+|\S+\.\w+\/\S*|[@#]\S+|&\w+;/g, ' ').replace(/['’]/g, '')
        .split(/[^\p{L}\p{M}]+/u).filter(w => w.length > 2 && !STOPWORDS.has(w));
}

/** Average likes, retweets and replies per post for each sentiment. Comments would only pull the averages down. */
function engagement(items) {
    return SENTIMENTS.map(s => {
        const group = items.filter(i => i.sentiment === s && i.type !== 'comment');
        const mean = key => group.reduce((sum, i) => sum + (Number(i[key]) || 0), 0) / (group.length || 1);
        return [mean('like_count'), mean('retweet_count'), mean('reply_count')];
    });
}

function summary(items) {
    const counts = empty();
    let score = 0;
    for (const item of items) { counts[item.sentiment]++; score += item.sentiment_score; }
    const percent = n => `${(items.length ? n / items.length * 100 : 0).toFixed(1)}%`;
    return [
        ['Posts and comments', items.length.toLocaleString('en')],
        ['Positive', percent(counts.Positive)],
        ['Neutral', percent(counts.Neutral)],
        ['Negative', percent(counts.Negative)],
        ['Average score (-1 to 1)', (items.length ? score / items.length : 0).toFixed(2)]
    ];
}

// ---- Drawing ----

const bar = { maxBarThickness: 24, borderRadius: 3, borderColor: '#fff', borderWidth: 1 };

function options(title, { horizontal = false, stacked = true, percent = false, x, y, legend = true } = {}) {
    const value = {
        stacked, beginAtZero: true, grid: { color: '#e7e7e7' },
        ticks: { precision: percent || !stacked ? undefined : 0, callback: percent ? v => `${v}%` : undefined },
        ...(percent && { max: 100 })
    };
    if (!percent) delete value.ticks.callback;
    const category = { stacked, grid: { display: false }, ticks: { autoSkip: !horizontal } };
    const named = (axis, text) => ({ ...axis, title: { display: !!text, text } });
    return {
        responsive: true,
        animation: false, // eight graphs at once: draw them immediately when the tab opens
        maintainAspectRatio: false,
        indexAxis: horizontal ? 'y' : 'x',
        interaction: { mode: 'index', intersect: false, axis: horizontal ? 'y' : 'x' },
        plugins: {
            title: { display: true, text: title, font: { size: 16, weight: 'bold' } },
            legend: { display: legend, position: 'bottom' }
        },
        scales: { x: named(horizontal ? value : category, x), y: named(horizontal ? category : value, y) }
    };
}

const stacked = groups => ({
    labels: groups.map(([label]) => label),
    datasets: SENTIMENTS.map(s => ({ label: s, data: groups.map(([, c]) => c[s]), backgroundColor: COLORS[s], ...bar }))
});

/** One Chart.js configuration per graph. config is null when the data has nothing to show in it. */
function graphs(items) {
    const time = overTime(items);
    const hours = byHour(items);
    const platforms = largest(countBy(items, i => [i.platform || 'unknown']), 6);
    const hashtags = largest(countBy(items, i => (i.hashtags || []).map(h => `#${h}`)), 10);
    const commonWords = largest(countBy(items, words), 15, 2);
    const users = largest(countBy(items, i => i.username ? [i.username] : []), 10, 2);
    const averages = engagement(items);
    const shares = stacked(platforms);
    shares.datasets.forEach(d => { d.data = d.data.map((n, i) => n / total(platforms[i][1]) * 100); });
    const shareOptions = options('Sentiment share by platform', { horizontal: true, percent: true });
    shareOptions.plugins.tooltip = {
        callbacks: {
            label: c => `${c.dataset.label}: ${c.raw.toFixed(1)}% (${platforms[c.dataIndex][1][c.dataset.label]} posts)`
        }
    };
    const chart = (groups, opts) => groups.length ? { type: 'bar', data: stacked(groups), options: opts } : null;

    return [
        ['time', 'No dates in this data', chart(time.groups, options(`Sentiment per ${time.unit}`, { y: 'Posts' }))],
        ['scores', 'No results', items.length ? chart(scoreSteps(items),
            options('How strong the sentiment is', { x: 'Score, from very negative to very positive', y: 'Posts' })) : null],
        ['platforms', 'No results', platforms.length ? { type: 'bar', data: shares, options: shareOptions } : null],
        ['hours', 'No dates in this data', chart(hours, options('Sentiment by hour of day', { x: 'Hour (UTC)', y: 'Posts' }))],
        ['hashtags', 'No hashtags in this data', chart(hashtags, options('Sentiment of the top hashtags', { horizontal: true, x: 'Posts' }))],
        ['words', 'No word appears twice', chart(commonWords, options('Most common words', { horizontal: true, x: 'Posts using the word' }))],
        ['users', 'No user appears twice', chart(users, options('Most active users', { horizontal: true, x: 'Posts' }))],
        ['engagement', 'No likes, retweets or replies in this data', averages.flat().some(Boolean) ? {
            type: 'bar',
            data: {
                labels: ['Likes', 'Retweets', 'Replies'],
                datasets: SENTIMENTS.map((s, i) => ({ label: s, data: averages[i], backgroundColor: COLORS[s], ...bar }))
            },
            options: options('Average engagement by sentiment', { stacked: false, y: 'Average per post' })
        } : null]
    ];
}

module.exports = { graphs, summary, overTime, byHour, scoreSteps, words, countBy, engagement };

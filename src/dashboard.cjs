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

const shortNumber = n => n >= 10000 ? `${+(n / 1000).toFixed(1)}K` : n.toLocaleString('en', { maximumFractionDigits: n < 10 ? 1 : 0 });

/**
 * Chart.js plugin that writes the numbers on every graph: on slices, inside stacked bars with
 * the total at the end, and above other bars. A number that does not fit is left to the tooltip.
 */
const valueLabels = {
    id: 'valueLabels',
    afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const horizontal = chart.options.indexAxis === 'y';
        const percent = chart.options.plugins.valueLabels?.percent;
        const isStacked = Object.values(chart.options.scales || {}).some(axis => axis?.stacked);
        const visible = chart.data.datasets.filter((_, d) => chart.isDatasetVisible(d));
        const totalAt = i => visible.reduce((sum, dataset) => sum + (dataset.data[i] || 0), 0);
        const ends = new Map(); // where each stacked bar ends: index -> { x, y, width }
        const write = (text, x, y, color) => { ctx.fillStyle = color; ctx.fillText(text, x, y); };
        ctx.save();
        ctx.font = '11px sans-serif';
        ctx.textBaseline = 'middle';
        chart.data.datasets.forEach((dataset, d) => {
            const meta = chart.getDatasetMeta(d);
            if (!chart.isDatasetVisible(d)) return;
            const sum = dataset.data.reduce((a, b) => a + b, 0);
            meta.data.forEach((element, i) => {
                const value = dataset.data[i];
                if (!value) return;
                const color = Array.isArray(dataset.backgroundColor) ? dataset.backgroundColor[i] : dataset.backgroundColor;
                const inside = color === COLORS.Neutral ? '#191919' : '#fff';
                ctx.textAlign = 'center';
                if (meta.type !== 'bar') {
                    if (!chart.getDataVisibility(i) || value / sum < 0.04) return;
                    const { x, y } = element.tooltipPosition(true);
                    write(`${shortNumber(value)} (${(value / sum * 100).toFixed(1)}%)`, x, y, inside);
                    return;
                }
                const { x, y, base, width, height } = element.getProps(['x', 'y', 'base', 'width', 'height'], true);
                const text = percent ? `${Math.round(value)}%` : shortNumber(value);
                const space = ctx.measureText(text).width + 4;
                if (!isStacked) {
                    if (space <= width + 7) write(text, x, y - 8, '#444');
                    return;
                }
                ends.set(i, { x, y, width });
                if (value === totalAt(i) && !percent) return; // the total already says it
                if (width >= (horizontal ? space : Math.max(space - 2, 16)) && height >= 12) {
                    write(text, horizontal ? (x + base) / 2 : x, horizontal ? y : (y + base) / 2, inside);
                }
            });
        });
        if (!percent) {
            for (const [i, { x, y, width }] of ends) {
                const text = shortNumber(totalAt(i));
                ctx.textAlign = horizontal ? 'left' : 'center';
                if (horizontal || ctx.measureText(text).width <= width + 8) write(text, horizontal ? x + 5 : x, horizontal ? y : y - 8, '#444');
            }
        }
        ctx.restore();
    }
};

const bar = { maxBarThickness: 24, borderRadius: 3, borderColor: '#fff', borderWidth: 1 };

function options(title, { horizontal = false, stacked = true, percent = false, x, y, legend = true } = {}) {
    const value = {
        stacked, beginAtZero: true, grid: { color: '#e7e7e7' },
        ticks: { precision: percent || !stacked ? undefined : 0, callback: percent ? v => `${v}%` : undefined },
        ...(percent ? { max: 100 } : { grace: '8%' }) // grace: room for the total at the end of a bar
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
            legend: { display: legend, position: 'bottom' },
            valueLabels: { percent }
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
    const platforms = largest(countBy(items, i => [i.platform || 'unknown']), 12);
    const hashtags = largest(countBy(items, i => (i.hashtags || []).map(h => `#${h}`)), 10);
    const commonWords = largest(countBy(items, words), 15, 2);
    const users = largest(countBy(items, i => i.username ? [i.username] : []), 10, 2);
    const averages = engagement(items);
    const shares = stacked(platforms);
    shares.datasets.forEach(d => { d.data = d.data.map((n, i) => n / total(platforms[i][1]) * 100); });
    const shareOptions = options('Sentiment share by platform', { horizontal: true, percent: true, x: 'Share of posts', y: 'Platform' });
    shareOptions.plugins.tooltip = {
        callbacks: {
            label: c => `${c.dataset.label}: ${c.raw.toFixed(1)}% (${platforms[c.dataIndex][1][c.dataset.label]} posts)`
        }
    };
    const chart = (groups, opts) => groups.length ? { type: 'bar', data: stacked(groups), options: opts } : null;

    return [
        ['time', 'No dates in this data', chart(time.groups, options(`Sentiment per ${time.unit}`, { x: time.unit[0].toUpperCase() + time.unit.slice(1), y: 'Posts' }))],
        ['scores', 'No results', items.length ? chart(scoreSteps(items),
            options('How strong the sentiment is', { x: 'Score, from very negative to very positive', y: 'Posts' })) : null],
        ['platforms', 'No results', platforms.length ? { type: 'bar', data: shares, options: shareOptions } : null],
        ['hours', 'No dates in this data', chart(hours, options('Sentiment by hour of day', { x: 'Hour (UTC)', y: 'Posts' }))],
        ['hashtags', 'No hashtags in this data', chart(hashtags, options('Sentiment of the top hashtags', { horizontal: true, x: 'Posts', y: 'Hashtag' }))],
        ['words', 'No word appears twice', chart(commonWords, options('Most common words', { horizontal: true, x: 'Posts using the word', y: 'Word' }))],
        ['users', 'No user appears twice', chart(users, options('Most active users', { horizontal: true, x: 'Posts', y: 'User' }))],
        ['engagement', 'No likes, retweets or replies in this data', averages.flat().some(Boolean) ? {
            type: 'bar',
            data: {
                labels: ['Likes', 'Retweets', 'Replies'],
                datasets: SENTIMENTS.map((s, i) => ({ label: s, data: averages[i], backgroundColor: COLORS[s], ...bar }))
            },
            options: options('Average engagement by sentiment', { stacked: false, x: 'Type of engagement', y: 'Average per post' })
        } : null]
    ];
}

module.exports = { graphs, valueLabels, summary, overTime, byHour, scoreSteps, words, countBy, engagement };

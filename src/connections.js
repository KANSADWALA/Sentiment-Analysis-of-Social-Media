// The Connections tab: where results are saved, importing posts from a database, and Power BI.
// Loaded after render.js and uses its helpers. The database work is done by the server, see backend/databases.py

const DB_TYPES = {
    mysql: { name: 'MySQL / MariaDB', port: 3306, fields: ['host', 'port', 'user', 'password', 'database', 'link', 'ssl'], link: 'mysql://user:password@host:3306/database' },
    postgresql: { name: 'PostgreSQL', port: 5432, fields: ['host', 'port', 'user', 'password', 'database', 'link', 'ssl'], link: 'postgresql://user:password@host:5432/database' },
    sqlserver: { name: 'SQL Server', port: 1433, fields: ['host', 'port', 'user', 'password', 'database', 'ssl'], note: 'Leave the user empty to sign in with your Windows account. For a named instance, write the host as PC\\SQLEXPRESS and leave the port empty.' },
    sqlite: { name: 'SQLite (a file)', fields: ['file'] },
    mongodb: { name: 'MongoDB', port: 27017, fields: ['host', 'port', 'user', 'password', 'database', 'link', 'ssl'], link: 'mongodb+srv://user:password@cluster.mongodb.net/database', note: 'Leave the user empty if your MongoDB has no login.' }
};
const DB_FIELDS = {
    host: { label: 'Host', placeholder: 'localhost' },
    port: { label: 'Port' },
    user: { label: 'User name' },
    password: { label: 'Password', type: 'password' },
    database: { label: 'Database name' },
    file: { label: 'SQLite file' },
    link: { label: 'Or paste a connection link', type: 'password' } // a link contains the password
};
const POWERBI_FIELDS = {
    TENANT_ID: ['Tenant ID', 'Azure portal: Microsoft Entra ID, Overview, Tenant ID'],
    CLIENT_ID: ['Client ID', 'Azure portal: App registrations, your app, Application (client) ID'],
    CLIENT_SECRET: ['Client secret', 'Your app, Certificates and secrets: the Value of the secret, not its ID'],
    WORKSPACE_ID: ['Workspace ID', 'In the address of your workspace in Power BI, after /groups/'],
    REPORT_ID: ['Report ID', 'In the address of your report in Power BI, after /reports/']
};
const byId = id => document.getElementById(id);
const dbForms = {};

/** The button stays off while the work runs, so a double click cannot start it twice. */
async function busy(button, text, work) {
    if (button.disabled) return;
    const html = button.innerHTML;
    button.disabled = true;
    button.textContent = text;
    try { await work(); } finally { button.disabled = false; button.innerHTML = html; }
}

function setNote(element, text, type = 'info') {
    element.textContent = text;
    element.className = `connection-status ${type}`;
}

async function remember(name, value) {
    if (!await ipcRenderer.invoke('save-secret', name, value)) {
        showToast('This computer cannot encrypt passwords, so these settings were not saved. Enter them again next time.', 'warning');
    }
}

/** One database form. role: 'results' or 'import'. extra: more choices for the type list. */
function createDbForm(role, extra) {
    const root = byId(`${role}-db-form`);
    const options = { ...extra, ...Object.fromEntries(Object.entries(DB_TYPES).map(([type, t]) => [type, t.name])) };
    root.innerHTML = `
        <div class="form-group">
            <label for="${role}-type">Database type</label>
            <select id="${role}-type">${Object.entries(options).map(([value, name]) => `<option value="${value}">${escapeHtml(name)}</option>`).join('')}</select>
        </div>
        ${Object.entries(DB_FIELDS).map(([field, f]) => `
        <div class="form-group" data-field="${field}">
            <label for="${role}-${field}">${f.label}</label>
            <input type="${f.type || 'text'}" id="${role}-${field}" autocomplete="off" spellcheck="false" placeholder="${f.placeholder || ''}">
            ${field === 'file' ? `<button type="button" class="btn btn-sm btn-secondary" id="${role}-browse">Browse...</button>` : ''}
        </div>`).join('')}
        <div class="form-group" data-field="ssl">
            <label class="check-label"><input type="checkbox" id="${role}-ssl"> Require a secure connection (SSL). Most cloud databases need this.</label>
        </div>
        <p class="connection-note" id="${role}-note"></p>
        <div class="connection-buttons">
            <button type="button" class="btn btn-primary" id="${role}-connect"><i class="fas fa-plug"></i> Connect</button>
            <button type="button" class="btn btn-secondary" id="${role}-disconnect" hidden>Disconnect</button>
        </div>
        <p class="connection-status" id="${role}-status" role="status"></p>`;
    const field = name => byId(`${role}-${name}`);
    const form = {
        saved: null,
        connected: false,
        /** Is this still the login that was saved? Only then may its saved password be used. */
        sameLogin() {
            return !!form.saved && ['type', 'host', 'port', 'user'].every(name => String(form.saved[name] || '') === field(name).value.trim());
        },
        showFields() {
            const type = DB_TYPES[field('type').value];
            root.querySelectorAll('[data-field]').forEach(row => { row.hidden = !type?.fields.includes(row.dataset.field); });
            field('port').placeholder = type?.port || '';
            field('note').textContent = type?.note || '';
            const keep = 'Saved. Leave empty to keep it';
            field('password').placeholder = form.sameLogin() && form.saved.password ? keep : '';
            field('link').placeholder = form.sameLogin() && form.saved.link ? keep : type?.link || '';
        },
        read() {
            const type = field('type').value;
            const settings = { type };
            for (const name of DB_TYPES[type]?.fields || []) {
                settings[name] = name === 'ssl' ? field(name).checked : name === 'password' ? field(name).value : field(name).value.trim();
            }
            if (form.sameLogin() && !settings.link) {
                settings.password ||= form.saved.password;
                if (!settings.host) settings.link = form.saved.link;
            }
            return settings;
        },
        fill(settings) {
            form.saved = settings;
            if (settings) {
                field('type').value = settings.type in options ? settings.type : 'mysql';
                for (const name of ['host', 'port', 'user', 'database', 'file']) field(name).value = settings[name] || '';
                field('ssl').checked = !!settings.ssl;
            }
            field('password').value = '';
            field('link').value = '';
            form.showFields();
        },
        setConnected(connected) {
            form.connected = connected;
            field('disconnect').hidden = !connected;
        },
        async connect(settings, create = false) {
            setNote(field('status'), 'Connecting...');
            try {
                const answer = await postJson('/db/connect', { role, settings, create });
                form.setConnected(true);
                setNote(field('status'), `Connected to ${answer.description}`, 'success');
                logMessage(`Database for ${role}: connected to ${answer.description}`, 'info');
                return answer;
            } catch (error) {
                if (error.code === 'no_database' && role === 'results' && !create && await askToCreate(error.message)) return form.connect(settings, true);
                // The server keeps an earlier connection when a new one fails
                setNote(field('status'), error.message + (form.connected ? ' The earlier connection is still in use.' : ''), 'error');
                logMessage(`Database for ${role}: ${error.message}`, 'error');
                return null;
            }
        }
    };
    field('type').addEventListener('change', form.showFields);
    ['host', 'port', 'user'].forEach(name => field(name).addEventListener('input', form.showFields));
    field('browse').addEventListener('click', async () => {
        const filters = [{ name: 'SQLite databases', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] }, { name: 'All Files', extensions: ['*'] }];
        const chosen = role === 'results' // may be a new file; an existing one is added to, never replaced
            ? await ipcRenderer.invoke('open-save-dialog', { title: 'Choose or create a SQLite file', buttonLabel: 'Choose', defaultPath: path.join(appState.outputDirectory || '', 'sentiment.db'), filters })
            : await ipcRenderer.invoke('open-file-dialog', { title: 'Choose a SQLite file', filters, properties: ['openFile'] });
        if (chosen) field('file').value = chosen;
    });
    root.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.tagName === 'INPUT') field('connect').click(); });
    dbForms[role] = form;
    form.showFields();
    return form;
}

async function askToCreate(message) {
    const { response } = await ipcRenderer.invoke('show-message-box', {
        type: 'question', buttons: ['Create it', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true,
        message, detail: 'Do you want to create this database now?'
    });
    return response === 0;
}

// ---- Saving results

/** Save in parts, and stop at the first problem instead of waiting for the server again and again. */
async function saveResults(items = appState.analysisResults) {
    if (!items?.length) return showToast('There are no results to save yet', 'warning');
    const form = dbForms.results;
    const wanted = form?.saved && form.saved.type !== 'none';
    if (!form?.connected && !(wanted && await form.connect(form.saved))) {
        logMessage('The results were not saved to a database, because none is connected. See the Connections tab.', wanted ? 'warning' : 'info');
        setNote(byId('save-status'), 'Not saved: no database is connected.', 'error');
        if (wanted) showToast('The results were not saved: no connection to the database. See the Connections tab.', 'warning');
        return;
    }
    const size = 500;
    const status = byId('save-status');
    byId('btn-save-results').disabled = true;
    let done = 0;
    try {
        for (; done < items.length; done += size) {
            setNote(status, `Saving ${done} of ${items.length}...`);
            await postJson('/db/save', { data: items.slice(done, done + size) });
        }
        setNote(status, `Saved ${items.length} results at ${new Date().toLocaleTimeString()}`, 'success');
        logMessage(`Saved ${items.length} results to the database`, 'info');
    } catch (error) {
        const message = `Saved ${done} of ${items.length} results. ${error.message}`;
        setNote(status, `${message} Press "Save current results" to try again. Nothing is saved twice.`, 'error');
        logMessage(message, 'error');
        showToast('Not all results were saved. See the Connections tab.', 'warning');
    } finally {
        byId('btn-save-results').disabled = false;
    }
}

// ---- Importing posts

let previewNumber = 0;

function showTables(tables) {
    byId('import-table-area').hidden = !tables;
    if (!tables) return;
    byId('import-table').replaceChildren(...tables.map(name => new Option(name, name)));
    byId('btn-import-db').disabled = true;
    if (tables.length) previewTable();
    else setNote(byId('import-preview'), 'This database has no tables yet, or you may not see them.', 'error');
}

/** Read a few rows, so the person sees what will be imported before it happens. */
async function previewTable(keepColumn = false) {
    const mine = ++previewNumber; // a slower answer for an earlier choice must not replace this one
    const note = byId('import-preview');
    const columnList = byId('import-column');
    const table = byId('import-table').value;
    if (!keepColumn) columnList.replaceChildren(new Option('Find it automatically', ''));
    setNote(note, 'Looking at the table...');
    byId('btn-import-db').disabled = true;
    try {
        const { rows, columns } = await postJson('/db/read', { table, limit: 20 });
        if (mine !== previewNumber) return;
        if (!keepColumn) columnList.append(...columns.map(name => new Option(name, name)));
        if (!rows.length) return setNote(note, 'This table is empty.', 'error');
        const { posts } = toPosts(rows, { source: table, textField: columnList.value });
        setNote(note, `First text found: "${posts[0].text.slice(0, 120)}" (platform: ${posts[0].platform})`, 'success');
        byId('btn-import-db').disabled = false;
    } catch (error) {
        if (mine !== previewNumber) return;
        setNote(note, /^No post text/.test(error.message) ? 'No text was found automatically. Choose the column that holds the text.' : error.message, 'error');
    }
}

async function importFromDatabase() {
    const table = byId('import-table').value;
    const limit = Number(byId('import-limit').value);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100000) return showToast('Enter a number of posts from 1 to 100000', 'warning');
    updateStatus('Importing from the database...');
    try {
        const { rows, more } = await postJson('/db/read', { table, limit });
        const { posts, skipped } = toPosts(rows, { source: table, textField: byId('import-column').value });
        for (const post of posts) {
            // Row numbers such as 1, 2, 3 are used by every table: make them different from other tables' posts
            if (/^\d{1,9}$/.test(String(post.id))) post.id = `${table}:${post.id}`;
        }
        const added = addPosts(posts);
        if (!Object.keys(added).length) {
            showToast('These posts were already imported', 'warning');
            updateStatus('No new data imported');
            return;
        }
        showImported(added, skipped, `the table ${table}`, more ? ' The table has more rows. Raise "Maximum posts" to get them.' : '');
    } catch (error) {
        showToast(`Import failed: ${error.message}`, 'error');
        logMessage(`Database import failed: ${error.message}`, 'error');
        updateStatus('Import failed');
    }
}

// ---- Power BI

function fillPowerBI(settings) {
    appState.powerbi = settings;
    for (const name of Object.keys(POWERBI_FIELDS)) byId(`powerbi-${name}`).value = name === 'CLIENT_SECRET' ? '' : settings?.[name] || '';
    byId('powerbi-CLIENT_SECRET').placeholder = settings ? 'Saved. Leave empty to keep it' : '';
    byId('btn-powerbi-remove').hidden = !settings;
}

async function connectPowerBI() {
    const status = byId('powerbi-status');
    const settings = Object.fromEntries(Object.keys(POWERBI_FIELDS).map(name => [name, byId(`powerbi-${name}`).value.trim()]));
    settings.CLIENT_SECRET ||= appState.powerbi?.CLIENT_ID === settings.CLIENT_ID ? appState.powerbi.CLIENT_SECRET : '';
    setNote(status, 'Connecting...');
    try {
        await postJson('/get-powerbi-token', { config: settings });
        fillPowerBI(settings);
        await remember('powerbi', settings);
        setNote(status, 'Connected. Your report is in the Dashboard tab.', 'success');
        logMessage('Power BI: connected', 'info');
    } catch (error) {
        setNote(status, error.message, 'error');
        logMessage(`Power BI: ${error.message}`, 'warning');
    }
}

// ---- Start

function openTab(name) {
    document.querySelector(`[data-tab="${name}"]`).click();
}

/** Called once, when the server answers. */
async function setUpConnections() {
    try {
        const env = await (await callServer('/db/env')).json();
        const results = createDbForm('results', env.database ? { env: `From the .env file: ${env.database}` } : {});
        const source = createDbForm('import', { results: 'Same as the results database' });

        byId('results-connect').addEventListener('click', event => busy(event.currentTarget, 'Connecting...', async () => {
            const settings = results.read();
            if (!await results.connect(settings)) return;
            results.fill(settings);
            await remember('results', settings);
            if (appState.analysisResults?.length) setNote(byId('save-status'), 'Press "Save current results" to save the analysis you see now.');
        }));
        byId('results-disconnect').addEventListener('click', async () => {
            await postJson('/db/disconnect', { role: 'results' }).catch(() => {});
            results.setConnected(false);
            results.saved = { type: 'none' }; // also stops using .env, until the person connects again
            results.showFields();
            await remember('results', results.saved);
            setNote(byId('results-status'), 'Disconnected. Results are not saved to a database.');
        });
        byId('import-connect').addEventListener('click', event => busy(event.currentTarget, 'Connecting...', async () => {
            const settings = source.read();
            const answer = await source.connect(settings);
            if (!answer) return;
            source.fill(settings);
            await remember('import', settings);
            showTables(answer.tables);
        }));
        byId('import-disconnect').addEventListener('click', async () => {
            await postJson('/db/disconnect', { role: 'import' }).catch(() => {});
            source.setConnected(false);
            source.fill(null);
            await remember('import', null);
            showTables(null);
            setNote(byId('import-status'), 'Disconnected');
        });

        source.fill(await ipcRenderer.invoke('load-secret', 'import'));
        const saved = await ipcRenderer.invoke('load-secret', 'results') || (env.database ? { type: 'env' } : null);
        results.fill(saved);
        if (!saved || saved.type === 'none') {
            setNote(byId('results-status'), 'Not connected. Results are not saved to a database.');
        } else if (!await results.connect(saved)) {
            showToast('The results database could not be connected. See the Connections tab.', 'warning');
        }
    } catch (error) {
        logMessage(`Could not set up the database connections: ${error.message}`, 'error');
    }
}

byId('powerbi-fields').innerHTML = Object.entries(POWERBI_FIELDS).map(([name, [label, help]]) => `
    <div class="form-group">
        <label for="powerbi-${name}">${label} <span class="help-icon" data-tooltip="${help}">?</span></label>
        <input type="${name === 'CLIENT_SECRET' ? 'password' : 'text'}" id="powerbi-${name}" autocomplete="off" spellcheck="false">
    </div>`).join('');
ipcRenderer.invoke('load-secret', 'powerbi').then(fillPowerBI);
byId('btn-powerbi-connect').addEventListener('click', event => busy(event.currentTarget, 'Connecting...', connectPowerBI));
byId('btn-powerbi-remove').addEventListener('click', async () => {
    fillPowerBI(null);
    await remember('powerbi', null);
    byId('powerbi-frame').replaceChildren();
    setNote(byId('powerbi-status'), 'Removed from this computer');
});
byId('btn-powerbi-setup').addEventListener('click', () => { openTab('connections'); byId('powerbi-TENANT_ID').focus(); });
byId('btn-open-db-import').addEventListener('click', () => { openTab('connections'); byId('import-db-form').scrollIntoView({ behavior: 'smooth' }); });
byId('btn-save-results').addEventListener('click', () => saveResults());
byId('import-table').addEventListener('change', () => previewTable());
byId('import-column').addEventListener('change', () => previewTable(true));
byId('btn-import-db').addEventListener('click', event => busy(event.currentTarget, 'Importing...', importFromDatabase));

// Import required modules for Electron
const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');
const Chart = require('chart.js/auto');
const dashboard = require('./dashboard.cjs');
Chart.register(dashboard.valueLabels); // numbers on every graph, in both tabs and in the exports


// Flask server URL
const SERVER_URL = process.env.SERVER_URL || 'http://127.0.0.1:5000'; // Default to localhost if not set

// Posts, usernames and imported files are untrusted: escape them before using innerHTML
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}
console.log('Using SERVER_URL:', SERVER_URL);

// App state
const appState = {
    twitterConnected: false,
    instagramConnected: false,
    twitterData: [],
    instagramData: [],
    analysisResults: null,
    outputDirectory: null,
    logs: [],
    serverStatus: 'unknown'
};

// DOM Elements - Tabs
const tabs = document.querySelectorAll('.tab');
const tabPanes = document.querySelectorAll('.tab-pane');

// DOM Elements - Visualization Tabs
const vizTabs = document.querySelectorAll('.viz-tab');
const vizTabPanes = document.querySelectorAll('.viz-tab-pane');

// DOM Elements - Twitter
const twitterBearerToken = document.getElementById('twitter-bearer-token');
const twitterConnectBtn = document.getElementById('btn-twitter-connect');
console.log('Twitter connect button found:', !!twitterConnectBtn);

const twitterSearchType = document.getElementById('twitter-search-type');
const twitterSearchTerm = document.getElementById('twitter-search-term');
const twitterMaxTweets = document.getElementById('twitter-max-tweets');
const twitterFetchBtn = document.getElementById('btn-twitter-fetch');
const twitterStatusIndicator = document.getElementById('twitter-status-indicator') || createStatusIndicator('twitter');
console.log('Twitter status indicator found:', !!twitterStatusIndicator);


// DOM Elements - Instagram
const instagramSessionId = document.getElementById('instagram-session-id');
const instagramDsUserId = document.getElementById('instagram-ds-user-id');
const instagramCsrfToken = document.getElementById('instagram-csrf-token');
const instagramConnectBtn = document.getElementById('btn-instagram-connect');
const instagramSearchType = document.getElementById('instagram-search-type');
const instagramSearchTerm = document.getElementById('instagram-search-term');
const instagramMaxPosts = document.getElementById('instagram-max-posts');
const instagramFetchBtn = document.getElementById('btn-instagram-fetch');
const instagramStatusIndicator = document.getElementById('instagram-status-indicator') || createStatusIndicator('instagram');

// DOM Elements - Server Status
const serverStatusIndicator = document.getElementById('server-status-indicator') || createServerStatusIndicator();

// DOM Elements - Data Actions
const exportRawDataBtn = document.getElementById('btn-export-raw-data');
const importDataBtn = document.getElementById('btn-import-data');
const clearDataBtn = document.getElementById('btn-clear-data');
const twitterCountEl = document.getElementById('twitter-count');
const instagramCountEl = document.getElementById('instagram-count');
const totalCountEl = document.getElementById('total-count');

// DOM Elements - Analysis
const analysisMethodEl = document.getElementById('analysis-method');
const languageEl = document.getElementById('language');
const runAnalysisBtn = document.getElementById('btn-run-analysis');
const analysisSummaryEl = document.getElementById('analysis-summary');
const exportPdfBtn = document.getElementById('btn-export-pdf');

// DOM Elements - Visualization
const refreshVizBtn = document.getElementById('btn-refresh-viz');
const exportImagesBtn = document.getElementById('btn-export-images');
const generateReportBtn = document.getElementById('btn-generate-report');
const sentimentChartEl = document.getElementById('sentiment-chart');
const hashtagChartEl = document.getElementById('hashtag-chart');
const platformChartEl = document.getElementById('platform-chart');

// DOM Elements - Log
const logFilterEl = document.getElementById('log-filter');
const logSearchEl = document.getElementById('log-search');
const searchLogBtn = document.getElementById('btn-search-log');
const exportLogBtn = document.getElementById('btn-export-log');
const clearLogBtn = document.getElementById('btn-clear-log');
const logContentEl = document.getElementById('log-content');

// DOM Elements - Status Bar
const statusMessageEl = document.querySelector('.status-message');
const progressBarEl = document.getElementById('progress-bar');

// DOM Elements - Modal
const modal = document.getElementById('help-modal');
const modalTitle = document.getElementById('modal-title');
const modalBody = document.getElementById('modal-body');
const closeModal = document.querySelector('.close-modal');

// DOM Elements - Toast Container
const toastContainer = document.getElementById('toast-container');

// Chart instances
let sentimentChart = null;
let hashtagChart = null;
let platformChart = null;
let dashboardCharts = {};

// Helper function to create status indicators if they don't exist in the HTML
function createStatusIndicator(platform) {
    const container = document.querySelector(`.${platform}-container`) || document.body;
    const indicator = document.createElement('div');
    indicator.id = `${platform}-status-indicator`;
    indicator.className = 'status-indicator disconnected';
    indicator.innerHTML = '<span class="status-dot"></span><span class="status-text">Disconnected</span>';
    
    // Insert after connect button if possible
    const connectBtn = document.getElementById(`btn-${platform}-connect`);
    if (connectBtn && connectBtn.parentNode) {
        connectBtn.parentNode.insertBefore(indicator, connectBtn.nextSibling);
    } else {
        container.appendChild(indicator);
    }
    
    return indicator;
}

// Helper function to create server status indicator
function createServerStatusIndicator() {
    const statusBar = document.querySelector('.status-bar') || document.body;
    const indicator = document.createElement('div');
    indicator.id = 'server-status-indicator';
    indicator.className = 'server-status unknown';
    indicator.innerHTML = '<span class="status-dot"></span><span class="status-text">Server: Unknown</span>';
    
    statusBar.prepend(indicator);
    return indicator;
}

// Initialize app
document.addEventListener('DOMContentLoaded', async () => {
    console.log('DOM fully loaded');
    console.log('Twitter connect button available:', !!document.getElementById('btn-twitter-connect'));
    console.log('Instagram connect button available:', !!document.getElementById('btn-instagram-connect'));
    console.log('Server status indicator available:', !!document.getElementById('server-status-indicator'));

    // Get output directory from main process
    appState.outputDirectory = await ipcRenderer.invoke('get-output-directory');
    
    // Initialize UI
    initTabs();
    initVizTabs();
    initHelpTooltips();
    initModalHandlers();
    
    // Add event listeners
    addEventListeners();
    
    // The server needs a while to load the model, so keep checking until it answers
    ipcRenderer.on('log-message', (event, message, type) => logMessage(message, type));
    waitForServer();
    
    // Log app start
    logMessage('Application started', 'info');
    updateStatus('Ready');
});

// Update server status indicator
function updateServerStatus(status) {
    if (!serverStatusIndicator) return;
    
    // Remove all status classes
    serverStatusIndicator.classList.remove('unknown', 'checking', 'connected', 'disconnected', 'error');
    
    // Add the new status class
    serverStatusIndicator.classList.add(status);
    
    // Update the text
    const statusText = serverStatusIndicator.querySelector('.status-text');
    if (statusText) {
        switch (status) {
            case 'checking':
                statusText.textContent = 'Server: Checking...';
                break;
            case 'connected':
                statusText.textContent = 'Server: Connected';
                break;
            case 'disconnected':
                statusText.textContent = 'Server: Disconnected';
                break;
            case 'error':
                statusText.textContent = 'Server: Error';
                break;
            default:
                statusText.textContent = 'Server: Unknown';
        }
    }
}

// Update platform connection status indicator
function updateConnectionStatus(platform, status) {
    const indicator = document.getElementById(`${platform}-status-indicator`);
    if (!indicator) return;
    
    // Remove all status classes
    indicator.classList.remove('connected', 'disconnected', 'checking', 'error');
    
    // Add the new status class
    indicator.classList.add(status);
    
    // Update the text
    const statusText = indicator.querySelector('.status-text');
    if (statusText) {
        switch (status) {
            case 'checking':
                statusText.textContent = 'Checking...';
                break;
            case 'connected':
                statusText.textContent = 'Connected';
                break;
            case 'disconnected':
                statusText.textContent = 'Disconnected';
                break;
            case 'error':
                statusText.textContent = 'Error';
                break;
        }
    }
}

// Tab Initialization
function initTabs() {
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const tabId = tab.getAttribute('data-tab');
            
            // Deactivate all tabs and panes
            tabs.forEach(t => t.classList.remove('active'));
            tabPanes.forEach(p => p.classList.remove('active'));
            
            // Activate selected tab and pane
            tab.classList.add('active');
            document.getElementById(tabId).classList.add('active');
        });
    });
}

// Visualization Tab Initialization
function initVizTabs() {
    vizTabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const tabId = tab.getAttribute('data-viz-tab') + '-viz';
            
            // Deactivate all tabs and panes
            vizTabs.forEach(t => t.classList.remove('active'));
            vizTabPanes.forEach(p => p.classList.remove('active'));
            
            // Activate selected tab and pane
            tab.classList.add('active');
            document.getElementById(tabId).classList.add('active');
        });
    });
}

// Power BI dashboard, loaded when its tab is opened or Refresh is pressed
async function loadPowerBIDashboard() {
    const frame = document.getElementById('powerbi-frame');
    const message = document.getElementById('powerbi-message');
    try {
        message.textContent = 'Loading dashboard...';
        const { embedToken, embedUrl, reportId } = await postJson('/get-powerbi-token', {});
        const pbi = require('powerbi-client');
        const service = new pbi.service.Service(
            pbi.factories.hpmFactory, pbi.factories.wpmpFactory, pbi.factories.routerFactory);
        service.reset(frame);
        service.embed(frame, {
            type: 'report',
            id: reportId,
            embedUrl,
            accessToken: embedToken,
            tokenType: pbi.models.TokenType.Embed
        });
        message.textContent = '';
    } catch (error) {
        message.textContent = error.message;
        logMessage(`Power BI: ${error.message}`, 'warning');
    }
}

// Help tooltip initialization
function initHelpTooltips() {
    document.querySelectorAll('.help-icon').forEach(icon => {
        icon.addEventListener('click', (e) => {
            e.preventDefault();
            const tooltip = icon.getAttribute('data-tooltip');
            
            // Show tooltip in modal
            showModal('Help', tooltip);
        });
    });
}

// Modal handlers
function initModalHandlers() {
    closeModal.addEventListener('click', () => {
        modal.classList.remove('active');
    });
    
    window.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.classList.remove('active');
        }
    });
}

// Show modal with title and content
function showModal(title, content) {
    modalTitle.textContent = title;
    modalBody.innerHTML = content;
    modal.classList.add('active');
}

// Add event listeners for UI interactions
async function exportLog() {
    const savePath = await ipcRenderer.invoke('open-save-dialog', {
        title: 'Export Log',
        defaultPath: path.join(appState.outputDirectory, 'app_log.txt'),
        filters: [{ name: 'Text Files', extensions: ['txt'] }]
    });
    if (!savePath) return;
    const lines = appState.logs.map(l => `${l.timestamp} [${l.type.toUpperCase()}] ${l.message}`);
    await ipcRenderer.invoke('write-file', savePath, lines.join('\n'));
    showToast('Log exported successfully', 'success');
}

function clearLog() {
    if (logContentEl) {
        logContentEl.innerHTML = '';
        appState.logs = [];
        showToast('Log cleared', 'success');
    }
}

function addEventListeners() {
    // Helper function to safely add event listeners
    const safeAddListener = (element, event, handler) => {
        if (element && typeof handler === 'function') {
            element.addEventListener(event, handler);
        }
    };

    // Twitter
    safeAddListener(twitterConnectBtn, 'click', connectToTwitter);
    safeAddListener(twitterFetchBtn, 'click', fetchTwitterData);
    
    // Instagram
    safeAddListener(instagramConnectBtn, 'click', connectToInstagram);
    safeAddListener(instagramFetchBtn, 'click', fetchInstagramData);
    
    // Data actions
    safeAddListener(exportRawDataBtn, 'click', exportRawData);
    // Wrapped so the click event is not taken for clearBeforeImport
    safeAddListener(importDataBtn, 'click', () => importData(false));
    safeAddListener(clearDataBtn, 'click', clearData);
    
    // Analysis
    safeAddListener(runAnalysisBtn, 'click', runAnalysis);
    safeAddListener(exportPdfBtn, 'click', exportAsPdf);
    
    // Visualization
    safeAddListener(refreshVizBtn, 'click', refreshVisualizations);
    safeAddListener(exportImagesBtn, 'click', exportImages);
    safeAddListener(generateReportBtn, 'click', generateReport);
    
    // Power BI
    safeAddListener(document.querySelector('[data-tab="dashboard"]'), 'click', loadPowerBIDashboard);
    safeAddListener(document.getElementById('btn-refresh-powerbi'), 'click', loadPowerBIDashboard);
    
    // Logs
    safeAddListener(searchLogBtn, 'click', searchLogs);
    safeAddListener(exportLogBtn, 'click', exportLog);
    safeAddListener(clearLogBtn, 'click', clearLog);
    safeAddListener(logFilterEl, 'change', filterLogs);
    
    // Log search enter key
    if (logSearchEl) {
        logSearchEl.addEventListener('keyup', (e) => {
            if (e.key === 'Enter') searchLogs();
        });
    }
}

// Define searchLogs function if missing
function searchLogs() {
    const searchTerm = logSearchEl ? logSearchEl.value.toLowerCase() : '';
    const logItems = logContentEl ? logContentEl.querySelectorAll('.log-item') : [];
    
    logItems.forEach(item => {
        const text = item.textContent.toLowerCase();
        item.style.display = text.includes(searchTerm) ? 'block' : 'none';
    });
}


// Log message to application log
function logMessage(message, type = 'info') {
    const timestamp = new Date().toISOString();
    const logEntry = {
        timestamp,
        message,
        type
    };
    
    appState.logs.push(logEntry);
    
    // Update log UI if it exists
    if (logContentEl) {
        const logItem = document.createElement('div');
        logItem.className = `log-item ${type}`;
        logItem.innerHTML = `
            <span class="log-timestamp">${timestamp}</span>
            <span class="log-type">${type.toUpperCase()}</span>
            <span class="log-message">${escapeHtml(message)}</span>
        `;
        
        logContentEl.appendChild(logItem);
        
        // Scroll to bottom
        logContentEl.scrollTop = logContentEl.scrollHeight;
    }
    
    // Also log to console
    console.log(`[${type.toUpperCase()}] ${message}`);
}

// Update status message
function updateStatus(message) {
    if (statusMessageEl) {
        statusMessageEl.textContent = message;
    }
}

// Append only the items whose id is not there yet; returns how many were added
function addNewItems(key, items) {
    const seen = new Set(appState[key].map(item => item.id));
    const fresh = items.filter(item => !seen.has(item.id) && seen.add(item.id));
    appState[key] = [...appState[key], ...fresh];
    return fresh.length;
}

// Update data counts
function updateDataCounts() {

    const twitterCount = appState.twitterData.length;
    const instagramCount = appState.instagramData.length;
    const totalCount = twitterCount + instagramCount;
    
    // Update UI
    if (twitterCountEl) twitterCountEl.textContent = twitterCount;
    if (instagramCountEl) instagramCountEl.textContent = instagramCount;
    if (totalCountEl) totalCountEl.textContent = totalCount;
    
    // Log counts
    console.log(`Data counts updated: Twitter (${twitterCount}), Instagram (${instagramCount}), Total (${totalCount})`);
    
    // Enable/disable buttons based on data availability
    const hasData = totalCount > 0;
    if (exportRawDataBtn) exportRawDataBtn.disabled = !hasData;
    if (clearDataBtn) clearDataBtn.disabled = !hasData;
    if (runAnalysisBtn) runAnalysisBtn.disabled = !hasData;

}

// Fix the connectToTwitter function around line 468
async function connectToTwitter() {
    try {
        // Check if server is available first
        if (appState.serverStatus !== 'connected') {
            await checkServerStatus();
        }
        
        if (appState.serverStatus !== 'connected') {
            showToast('Cannot connect to Twitter API: Backend server is not running', 'error');
            updateConnectionStatus('twitter', 'error');
            return;
        }
        
        updateStatus('Connecting to Twitter API...');
        updateConnectionStatus('twitter', 'checking');
        setProgress(30);
        
        // Validate inputs
        if (!twitterBearerToken.value) {
            showToast('Please enter Twitter bearer token', 'error');
            updateStatus('Twitter API connection failed');
            updateConnectionStatus('twitter', 'disconnected');
            setProgress(0);
            return;
        }
        
        logMessage('Verifying Twitter bearer token...', 'info');
        
        // Call the Flask API to verify the Twitter credentials
        const response = await fetch(`${SERVER_URL}/verify-credentials`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                source: 'twitter',
                twitter_bearer_token: twitterBearerToken.value
            }),
        });
        
        setProgress(70);
        
        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Failed to verify Twitter credentials');
        }
        
        const result = await response.json();
        
        // Mark as connected
        appState.twitterConnected = true;
        twitterConnectBtn.classList.add('connected');
        twitterConnectBtn.innerHTML = '<i class="fas fa-check"></i> Connected';
        updateConnectionStatus('twitter', 'connected');
        
        showToast('Connected to Twitter API', 'success');
        logMessage('Twitter bearer token validated successfully', 'info');
        updateStatus('Connected to Twitter API');
        setProgress(100);
        
        // Enable fetch button
        twitterFetchBtn.disabled = false;
        
        // Reset progress after a delay
        setTimeout(() => setProgress(0), 1000);
    } catch (error) {
        console.error('Twitter connection error:', error);  // Add this line for debugging
        showToast(`${error.message}`, 'error');
        logMessage(`Twitter API connection failed: ${error.message}`, 'error');
        updateStatus('Twitter API connection failed');
        updateConnectionStatus('twitter', 'error');
        setProgress(0);
        
        // Reset connection UI
        appState.twitterConnected = false;
        twitterConnectBtn.classList.remove('connected');
        twitterConnectBtn.innerHTML = 'Connect';
        twitterFetchBtn.disabled = true;
    }
}

// Instagram API connection (continued)
async function connectToInstagram() {
    try {
        // Check if server is available first
        if (appState.serverStatus !== 'connected') {
            await checkServerStatus();
        }
        
        if (appState.serverStatus !== 'connected') {
            showToast('Cannot connect to Instagram API: Backend server is not running', 'error');
            updateConnectionStatus('instagram', 'error');
            return;
        }
        
        updateStatus('Connecting to Instagram API...');
        updateConnectionStatus('instagram', 'checking');
        setProgress(30);
        
        // Validate inputs
        if (!instagramSessionId.value || !instagramDsUserId.value || !instagramCsrfToken.value) {
            showToast('Please enter all Instagram credentials', 'error');
            updateStatus('Instagram API connection failed');
            updateConnectionStatus('instagram', 'disconnected');
            setProgress(0);
            return;
        }
        
        logMessage('Verifying Instagram credentials...', 'info');
        
        // Call the Flask API to verify the Instagram credentials
        const response = await fetch(`${SERVER_URL}/verify-credentials`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                source: 'instagram',
                instagram_session_id: instagramSessionId.value,
                instagram_ds_user_id: instagramDsUserId.value,
                instagram_csrf_token: instagramCsrfToken.value
            }),
        });
        
        setProgress(70);
        
        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Failed to verify Instagram credentials');
        }
        
        const result = await response.json();
        
        // Mark as connected
        appState.instagramConnected = true;
        instagramConnectBtn.classList.add('connected');
        instagramConnectBtn.innerHTML = '<i class="fas fa-check"></i> Connected';
        updateConnectionStatus('instagram', 'connected');
        
        showToast('Connected to Instagram API', 'success');
        logMessage('Instagram credentials validated successfully', 'info');
        updateStatus('Connected to Instagram API');
        setProgress(100);
        
        // Enable fetch button
        instagramFetchBtn.disabled = false;
        
        // Reset progress after a delay
        setTimeout(() => setProgress(0), 1000);
    } catch (error) {
        showToast(`${error.message}`, 'error');
        logMessage(`Instagram API connection failed: ${error.message}`, 'error');
        updateStatus('Instagram API connection failed');
        updateConnectionStatus('instagram', 'error');
        setProgress(0);
        
        // Reset connection UI
        appState.instagramConnected = false;
        instagramConnectBtn.classList.remove('connected');
        instagramConnectBtn.innerHTML = 'Connect';
        instagramFetchBtn.disabled = true;
    }
}

// Enhanced Analysis Report with Styled Summary and Insightful Hashtag Trends

function renderAnalysisReport(data) {
    const container = document.getElementById('analysis-summary');
    if (!container) {
        console.error('Analysis summary container not found');
        return;
    }
    container.innerHTML = '';

    const summarySection = document.createElement('div');
    summarySection.className = 'analysis-summary';

    const total = data.length;
    const sentimentCounts = { Positive: 0, Neutral: 0, Negative: 0 };
    const platformCounts = {};
    const hashtags = {};
    const hashtagUsers = {};
    const userDetails = {};
    const timestamps = {};

    data.forEach(item => {
        const sentiment = item.sentiment;
        sentimentCounts[sentiment] = (sentimentCounts[sentiment] || 0) + 1;

        const platform = item.platform || 'Unknown';
        platformCounts[platform] = (platformCounts[platform] || 0) + 1;

        const username = item.username || item.ownerUsername || null;
        const location = item.user_location || item.locationName || null;

        (item.hashtags || []).forEach(tag => {
            const key = tag.toLowerCase();
            if (!hashtags[key]) {
                hashtags[key] = 0;
                hashtagUsers[key] = new Set();
                userDetails[key] = {};
                timestamps[key] = [];
            }
            hashtags[key]++;
            if (username && typeof username === 'string' && username.trim()) {
                hashtagUsers[key].add(username);
                if (!userDetails[key][username]) {
                    userDetails[key][username] = location || null;
                }
            }
            if (item.timestamp) timestamps[key].push(new Date(item.timestamp));
        });
    });

    const topHashtags = Object.entries(hashtags)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([tag, count]) => {
            const users = Array.from(hashtagUsers[tag]);
            const userList = users.map(user => {
                const loc = userDetails[tag][user];
                return `<li><strong>${escapeHtml(user)}</strong>${loc ? ` <span class='user-location'>(📍 ${escapeHtml(loc)})</span>` : ''}</li>`;
            }).join('');

            return `
                <div class="tag-card">
                    <div class="tag-name">#${escapeHtml(tag)}</div>
                    <div class="tag-stats">Used in <strong>${count}</strong> posts</div>
                    <div class="tag-users">
                        <ul>${userList}</ul>
                    </div>
                </div>`;
        }).join('');

    summarySection.innerHTML = `
        <div class="card-section">
            <h2 class="section-title">🫠 Sentiment Distribution</h2>
            <div class="summary-stats">
                <div class="stat">
                    <span class="stat-value">${total}</span>
                    <span class="stat-label">Total Items</span>
                </div>
                <div class="stat positive">
                    <span class="stat-value">${sentimentCounts.Positive}</span>
                    <span class="stat-label">Positive</span>
                </div>
                <div class="stat neutral">
                    <span class="stat-value">${sentimentCounts.Neutral}</span>
                    <span class="stat-label">Neutral</span>
                </div>
                <div class="stat negative">
                    <span class="stat-value">${sentimentCounts.Negative}</span>
                    <span class="stat-label">Negative</span>
                </div>
            </div>
        </div>
        <div class="card-section">
            <h2 class="section-title">📱 Platform</h2>
            <div class="distribution-list">
                ${Object.entries(platformCounts).map(([platform, count]) => `
                    <div class="platform-card">
                        <strong>${escapeHtml(platform)}</strong><br>
                        <span class="count">${count} records</span>
                    </div>`).join('')}
            </div>
        </div>
        <div class="card-section">
            <h2 class="section-title">📈 Trending Hashtags</h2>
            <div class="tag-list">${topHashtags}</div>
        </div>
    `;

    container.appendChild(summarySection);

    const resultsSection = document.createElement('div');
    resultsSection.className = 'analysis-results';
    resultsSection.innerHTML = '<h2 class="section-title">🔍 Sample Results</h2>';

    const sampleSize = Math.min(5, data.length);
    const sampleResults = document.createElement('div');
    sampleResults.className = 'sample-results';

    for (let i = 0; i < sampleSize; i++) {
        const item = data[i];
        const resultItem = document.createElement('div');
        resultItem.className = `result-item ${item.sentiment.toLowerCase()}`;
        resultItem.innerHTML = `
            <p class="result-text">${escapeHtml(item.cleaned_text || item.text)}</p>
            <div class="result-meta">
                <span class="sentiment ${item.sentiment.toLowerCase()}">${item.sentiment}</span>
                ${item.platform ? `<span class="platform">${escapeHtml(item.platform)}${item.type === 'comment' ? ' comment' : ''}</span>` : ''}
            </div>
        `;
        sampleResults.appendChild(resultItem);
    }

    resultsSection.appendChild(sampleResults);
    container.appendChild(resultsSection);

    const style = document.createElement('style');
    style.textContent = `
        .analysis-summary {
            font-family: 'Segoe UI', sans-serif;
        }
        .card-section {
            background: #fff;
            border-radius: 8px;
            padding: 20px;
            margin-bottom: 20px;
            box-shadow: 0 2px 6px rgba(0,0,0,0.1);
        }
        .section-title {
            font-size: 1.2em;
            color: #333;
            margin-bottom: 12px;
        }
        .summary-stats {
            display: flex;
            gap: 15px;
            flex-wrap: wrap;
        }
        .stat {
            flex: 1;
            text-align: center;
            padding: 15px;
            border-radius: 6px;
            background: #f8f9fa;
        }
        .stat-value {
            font-size: 1.8em;
            font-weight: 700;
            display: block;
            color: #343a40;
        }
        .stat-label {
            font-size: 0.95em;
            opacity: 0.75;
        }
        .positive .stat-value { color: #28a745; }
        .neutral .stat-value { color: #ffc107; }
        .negative .stat-value { color: #dc3545; }
        .distribution-list, .tag-list {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
        }
        .platform-card, .tag-card {
            background: #f1f3f5;
            padding: 10px 15px;
            border-radius: 6px;
            flex: 1 1 200px;
        }
        .platform-card .count {
            color: #555;
            font-size: 0.95em;
        }
        .tag-name {
            font-weight: bold;
            font-size: 1em;
            color: #007bff;
        }
        .tag-stats {
            font-size: 0.9em;
            color: #333;
            margin-top: 4px;
        }
        .tag-users ul {
            margin: 8px 0 0 0;
            padding: 0;
            list-style: none;
        }
        .tag-users li {
            font-size: 0.85em;
            color: #555;
        }
        .user-location {
            color: #888;
        }
        .analysis-results {
            margin-top: 30px;
        }
        .result-item {
            padding: 15px;
            margin: 10px 0;
            border-left: 5px solid #dee2e6;
            background: #fafafa;
            border-radius: 4px;
        }
        .result-item.positive { border-left-color: #28a745; }
        .result-item.neutral { border-left-color: #ffc107; }
        .result-item.negative { border-left-color: #dc3545; }
        .result-text {
            margin-bottom: 8px;
            font-size: 1em;
            color: #212529;
        }
        .result-meta {
            font-size: 0.9em;
            display: flex;
            gap: 12px;
            align-items: center;
        }
        .sentiment {
            padding: 3px 6px;
            border-radius: 3px;
            font-weight: 600;
            font-size: 0.85em;
        }
        .sentiment.positive { background: #d4edda; color: #155724; }
        .sentiment.neutral { background: #fff3cd; color: #856404; }
        .sentiment.negative { background: #f8d7da; color: #721c24; }
    `;
    container.appendChild(style);
}


async function fetchTwitterData() {
    try {
        if (!appState.twitterConnected) {
            showToast('Please connect to Twitter API first', 'error');
            return;
        }
        
        // Validate inputs and sanitize data
        if (!twitterSearchTerm.value || twitterSearchTerm.value.trim() === '') {
            showToast('Please enter a search term', 'error');
            return;
        }
        
        // Sanitize search term to avoid path-related issues
        const searchTerm = twitterSearchTerm.value.trim();
        
        // Validate search type
        const validSearchTypes = ['hashtag', 'username'];
        if (!validSearchTypes.includes(twitterSearchType.value)) {
            showToast('Invalid search type selected', 'error');
            return;
        }
        
        updateStatus('Fetching Twitter data...');
        setProgress(10);
        logMessage(`Starting Twitter data fetch: ${twitterSearchType.value} - ${searchTerm}`, 'info');
        
        // Log request parameters for debugging
        console.log('Twitter fetch request parameters:', {
            source: 'twitter',
            twitter_bearer_token: twitterBearerToken.value ? '[REDACTED]' : 'MISSING',
            search_type: twitterSearchType.value,
            query: searchTerm,
            max_results: parseInt(twitterMaxTweets.value) || 100
        });
        
        // Call the Flask API to fetch Twitter data with sanitized inputs
        const response = await fetch(`${SERVER_URL}/collect`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                source: 'twitter',
                twitter_bearer_token: twitterBearerToken.value,
                search_type: twitterSearchType.value,
                query: searchTerm,  // Using sanitized search term
                max_results: parseInt(twitterMaxTweets.value) || 100
            })
        });
        
        setProgress(50);
        
        // Handle response error
        if (!response.ok) {
            let errorMessage = 'Failed to fetch Twitter data';
            try {
                const errorData = await response.json();
                errorMessage = errorData.error || errorMessage;
                
                // If we have a detailed error trace, log it
                if (errorData.trace) {
                    console.error('Error trace:', errorData.trace);
                }
            } catch (parseError) {
                console.error('Could not parse error response:', parseError);
            }
            throw new Error(errorMessage);
        }
        
        const result = await response.json();
        console.log('Twitter fetch result structure:', Object.keys(result)); // Debug log

        if (!result.data) {
            throw new Error('No data received from server');
        }
        
        if (Array.isArray(result.data)) {
            addNewItems('twitterData', result.data);
            console.log('Updated Twitter data count:', appState.twitterData.length); // Debug log
            
            updateDataCounts();
            
            // Now run analysis on the collected data
            await runAnalysis();

            showToast(`Successfully fetched ${result.data.length} tweets`, 'success');
            logMessage(`Twitter data fetch completed: ${result.data.length} tweets retrieved`, 'info');
        } else {
            console.error('Twitter fetch error: Expected array but got', typeof result.data);
            throw new Error('Invalid data structure received from server');
        }

        setProgress(100);
        
        // Enable data actions
        exportRawDataBtn.disabled = false;
        clearDataBtn.disabled = false;
        runAnalysisBtn.disabled = false;

        // Reset progress after a delay
        setTimeout(() => setProgress(0), 1000);
    } catch (error) {
        console.error('Twitter fetch error:', error);
        showToast(`Twitter data fetch failed: ${error.message}`, 'error');
        logMessage(`Twitter data fetch failed: ${error.message}`, 'error');
        updateStatus('Twitter data fetch failed');
        setProgress(0);
    }
}

// Fetch Instagram data
async function fetchInstagramData() {
    try {
        if (!appState.instagramConnected) {
            showToast('Please connect to Instagram API first', 'error');
            return;
        }
        
        // Validate inputs
        if (!instagramSearchTerm.value) {
            showToast('Please enter a search term', 'error');
            return;
        }
        
        updateStatus('Fetching Instagram data...');
        setProgress(10);
        logMessage(`Starting Instagram data fetch: ${instagramSearchType.value} - ${instagramSearchTerm.value}`, 'info');
        
        // Call the Flask API to fetch Instagram data
        const response = await fetch(`${SERVER_URL}/collect`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                source: 'instagram',
                instagram_session_id: instagramSessionId.value,
                instagram_ds_user_id: instagramDsUserId.value,
                instagram_csrf_token: instagramCsrfToken.value,
                search_type: instagramSearchType.value,
                query: instagramSearchTerm.value,
                max_results: parseInt(instagramMaxPosts.value) || 50
            })
        });
        
        // setProgress(70);
        
        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Failed to fetch Instagram data');
        }
                
        // Add data to state
        const result = await response.json();
        console.log('Instagram fetch result:', result); // Debug log

        if (Array.isArray(result.data)) {
            addNewItems('instagramData', result.data);
            console.log('Updated Instagram data count:', appState.instagramData.length); // Debug log

            updateDataCounts();
            // Now run analysis on the collected data
            await runAnalysis();

            showToast(`Successfully fetched ${result.data.length} Instagram posts`, 'success');
            logMessage(`Instagram data fetch completed: ${result.data.length} posts retrieved`, 'info');
        } else {
            console.error('Instagram fetch error: Expected array but got', result.data);
            throw new Error('Invalid data received from server.', 'error');
        }

        setProgress(100);
        
        // Enable data actions
        exportRawDataBtn.disabled = false;
        clearDataBtn.disabled = false;
        runAnalysisBtn.disabled = false;

        setProgress(100);
        
        // Reset progress after a delay
        setTimeout(() => setProgress(0), 1000);
    } catch (error) {
        console.error('Instagram fetch error:', error);
        showToast(`Instagram data fetch failed: ${error.message}`, 'error');
        logMessage(`Instagram data fetch failed: ${error.message}`, 'error');
        updateStatus('Instagram data fetch failed');
        setProgress(0);
    }
}

// Export raw data to JSON file
async function exportRawData() {
    try {
        if (appState.twitterData.length === 0 && appState.instagramData.length === 0) {
            showToast('No data to export', 'error');
            return;
        }
        
        updateStatus('Exporting raw data...');
        setProgress(30);
        
        const data = {
            twitter: appState.twitterData,
            instagram: appState.instagramData,
            exportDate: new Date().toISOString()
        };
        
        // Get save path from main process
        const savePath = await ipcRenderer.invoke('open-save-dialog', {
            title: 'Export Raw Data',
            defaultPath: path.join(appState.outputDirectory, 'social_data_export.json'),
            filters: [{ name: 'JSON Files', extensions: ['json'] }]
        });
        
        if (!savePath) {
            updateStatus('Export cancelled');
            setProgress(0);
            return;
        }
        
        // Save file
        await ipcRenderer.invoke('write-file', savePath, JSON.stringify(data, null, 2));
        
        showToast('Data exported successfully', 'success');
        logMessage(`Raw data exported to ${savePath}`, 'info');
        updateStatus('Data exported successfully');
        setProgress(100);
        
        // Reset progress after a delay
        setTimeout(() => setProgress(0), 1000);
    } catch (error) {
        showToast(`Export failed: ${error.message}`, 'error');
        logMessage(`Data export failed: ${error.message}`, 'error');
        updateStatus('Export failed');
        setProgress(0);
    }
}

// Parse a JSON file, or JSON Lines (one object per line)
function parseImportFile(content) {
    const text = content.replace(/^\uFEFF/, '').trim();
    let data;
    try {
        data = JSON.parse(text);
    } catch (error) {
        const lines = text.split(/\r?\n/).filter(line => line.trim());
        try {
            if (lines.length < 2) throw error;
            data = lines.map(line => JSON.parse(line));
        } catch {
            throw new Error(`Invalid JSON format: ${error.message}`);
        }
    }
    if (!data || typeof data !== 'object') throw new Error('Expected a JSON object or list');
    return data;
}

async function importData(clearBeforeImport = false) {
    try {
        updateStatus('Importing data...');
        setProgress(30);

        // Get file path from main process
        const filePath = await ipcRenderer.invoke('open-file-dialog', {
            title: 'Import Data',
            filters: [
                { name: 'JSON Files', extensions: ['json'] },
                { name: 'All Files', extensions: ['*'] }
            ],
            properties: ['openFile']
        });
        
        if (!filePath) {
            updateStatus('Import cancelled');
            setProgress(0);
            return;
        }
        
        // Read file
        const fileContent = await ipcRenderer.invoke('read-file', filePath);
        const importedData = parseImportFile(fileContent);

        let twitterData = [];
        let instagramData = [];
        
        if (Array.isArray(importedData)) {
            // A flat list, such as an Apify export: decide item by item
            const isInstagram = item => 'caption' in item || 'ownerUsername' in item || 'shortCode' in item;
            const items = importedData.filter(item => item && typeof item === 'object');
            instagramData = items.filter(isInstagram);
            twitterData = items.filter(item => !isInstagram(item) && (item.tweet_text || item.text || item.full_text));
        } else {
            // Original logic for object with twitter/instagram keys
            twitterData = importedData.twitter || [];
            instagramData = importedData.instagram || [];
            
            // Deep search for twitter/instagram data
            const findDataArrays = (obj, path = '') => {
                if (!obj || typeof obj !== 'object') return;
                
                // Check if this object has twitter/instagram arrays
                if (Array.isArray(obj.twitter) && obj.twitter.length > 0 && twitterData.length === 0) {
                    console.log(`Found Twitter data at path: ${path}.twitter`);
                    twitterData = obj.twitter;
                }
                
                if (Array.isArray(obj.instagram) && obj.instagram.length > 0 && instagramData.length === 0) {
                    console.log(`Found Instagram data at path: ${path}.instagram`);
                    instagramData = obj.instagram;
                }
                
                // If we found what we're looking for, no need to continue
                if (twitterData.length > 0 && instagramData.length > 0) return;
                
                // Recursively search other objects
                for (const key in obj) {
                    if (obj[key] && typeof obj[key] === 'object') {
                        findDataArrays(obj[key], `${path}.${key}`.replace(/^\./, ''));
                    }
                }
                
                // Also check if any arrays might contain our data items
                if (Array.isArray(obj) && obj.length > 0 && twitterData.length === 0 && instagramData.length === 0) {
                    // Sample the first few items to determine what kind of data this might be
                    const sampleItems = obj.slice(0, Math.min(5, obj.length));
                    
                    // Check for common Twitter fields
                    const hasTwitterFields = sampleItems.some(item => 
                        item && typeof item === 'object' && 
                        (item.tweet_id || item.text || item.in_reply_to_status_id || item.tweet_text)
                    );
                    
                    // Check for common Instagram fields
                    const hasInstagramFields = sampleItems.some(item => 
                        item && typeof item === 'object' && 
                        (item.media_type || item.caption || item.permalink || item.shortcode || item.ownerUsername)
                    );
                    
                    if (hasTwitterFields && !hasInstagramFields) {
                        console.log(`Found what appears to be Twitter data array at path: ${path}`);
                        twitterData = obj;
                    } else if (hasInstagramFields && !hasTwitterFields) {
                        console.log(`Found what appears to be Instagram data array at path: ${path}`);
                        instagramData = obj;
                    }
                }
            };
            
            // Start recursive search from root object
            findDataArrays(importedData);
        }
        
        // *** KEY CHANGE #2: Check for data before proceeding ***
        // If no data was found at all, handle this case
        if ((twitterData.length === 0 && instagramData.length === 0) || 
            (!Array.isArray(twitterData) && !Array.isArray(instagramData))) {
            showToast('No Twitter or Instagram data found in import file. Please check your file format.', 'warning');
            logMessage('Import completed but no data was found in the file.', 'warning');
            setProgress(0);
            updateStatus('No data found in import');
            return;
        }
        
        // Clear only now, so that cancelling or picking a bad file loses nothing
        if (clearBeforeImport) {
            appState.twitterData = [];
            appState.instagramData = [];
            logMessage('Cleared existing data before import', 'info');
        }

        // Function to normalize data structure and ensure required fields
        const normalizeData = (items, dataType) => {
            return items.map(item => {
                if (!item) return null;
                
                // Create a new object with normalized structure
                const normalized = { ...item };
                
                // Ensure id field exists
                if (!normalized.id) {
                    // Built from the content, so importing the same file twice gives the same id
                    const text = item.tweet_text || item.caption || item.text || item.full_text || '';
                    normalized.id = item.tweet_id || item.id_str || item.media_id || item.shortCode || item.shortcode ||
                        `${dataType}_${item.username || item.ownerUsername || ''}_${item.date_time || item.timestamp || item.created_at || ''}_${text.slice(0, 60)}`;
                }
                
                return normalized;
            }).filter(item => item !== null);
        };

        // Normalize and deduplicate data
        const newTwitterCount = Array.isArray(twitterData) ?
            addNewItems('twitterData', normalizeData(twitterData, 'twitter')) : 0;
        const newInstagramCount = Array.isArray(instagramData) ?
            addNewItems('instagramData', normalizeData(instagramData, 'instagram')) : 0;
        
        const newDataAdded = newTwitterCount > 0 || newInstagramCount > 0;

        // Modified behavior for clarity when no new data is found
        if (!newDataAdded) {
            if (clearBeforeImport) {
                // This should never happen after clearing, but just in case
                showToast('No data found in import file. Please check your file format.', 'warning');
                logMessage('Import completed but no data was found in the file.', 'warning');
            } else {
                // Show a more helpful message about duplicates
                showToast('No new data imported. Detected duplicate records - try "Clear & Import" instead.', 'warning');
                logMessage('Import found only duplicate records. Suggest using Clear & Import option.', 'warning');
                
                // Add a clear and import button to the UI
                showClearAndImportOption();
            }
            setProgress(0);
            updateStatus('No new data imported');
            return;
        }

        updateDataCounts();
        showToast(`Data imported successfully: ${newTwitterCount} Twitter, ${newInstagramCount} Instagram records added`, 'success');
        logMessage(`Data imported from ${filePath}: ${newTwitterCount} Twitter, ${newInstagramCount} Instagram records added`, 'info');
        updateStatus('Data imported successfully');
        setProgress(100);
        
        // Enable data actions
        exportRawDataBtn.disabled = false;
        clearDataBtn.disabled = false;
        runAnalysisBtn.disabled = false;

        // Switch to Analyze tab
        const analyzeTabButton = document.querySelector('[data-tab="analysis"]');
        if (analyzeTabButton) {
            analyzeTabButton.click();
            logMessage('Auto-navigated to analysis tab after import', 'info');
        } else {
            console.error('Could not find analysis tab button');
        }

        // Auto-run COMPLETE analysis (replace all the custom logic below)
        setTimeout(async () => {
            updateDataCounts();
            const total = appState.twitterData.length + appState.instagramData.length;
            
            if (total > 0) {
                console.log('Starting automatic complete analysis after import...');
                // Simply call the existing runAnalysis function instead of custom logic
                await runAnalysis();
                console.log('Automatic analysis completed after import');
            }
        }, 500);

        // Reset progress after a delay
        setTimeout(() => setProgress(0), 1000);
    } catch (error) {
        console.error('Import error:', error);
        showToast(`Import failed: ${error.message}`, 'error');
        logMessage(`Data import failed: ${error.message}`, 'error');
        updateStatus('Import failed');
        setProgress(0);
        
    }
}

// New function to show the Clear & Import option when duplicates are detected
function showClearAndImportOption() {
    // Check if the option already exists
    if (document.getElementById('clear-import-option')) {
        return;
    }
    
    const duplicateHelpDiv = document.createElement('div');
    duplicateHelpDiv.id = 'clear-import-option';
    duplicateHelpDiv.className = 'mt-4 p-3 bg-yellow-50 border border-yellow-300 rounded-md';
    duplicateHelpDiv.innerHTML = `
        <h4 class="font-bold text-yellow-800">Duplicate Data Detected</h4>
        <p class="my-2">This file contains data that has already been imported. Would you like to:</p>
        <div class="flex space-x-3 mt-3">
            <button id="clear-import-btn" class="px-3 py-2 bg-yellow-600 text-white rounded hover:bg-yellow-700">
                Clear & Re-Import Data
            </button>
            <button id="dismiss-duplicate-msg" class="px-3 py-2 bg-gray-200 text-gray-700 rounded hover:bg-gray-300">
                Keep Existing Data
            </button>
        </div>
        <p class="text-sm mt-2 text-gray-600">
            "Clear & Re-Import" will remove all existing data and import this file from scratch.
        </p>
    `;
    
    // Add to the import container
    const importContainer = importDataBtn.closest('.panel');
    importContainer.appendChild(duplicateHelpDiv);
    
    // Add functionality to the clear & import button
    document.getElementById('clear-import-btn').addEventListener('click', () => {
        // Call importData with clearBeforeImport = true
        importData(true);
        // Remove the duplicate help div
        duplicateHelpDiv.remove();
    });
    
    // Add functionality to dismiss the message
    document.getElementById('dismiss-duplicate-msg').addEventListener('click', () => {
        duplicateHelpDiv.remove();
    });
}

// Buttons that need analysis results
function setResultButtons(enabled) {
    [exportPdfBtn, refreshVizBtn, exportImagesBtn, generateReportBtn].forEach(btn => {
        if (btn) btn.disabled = !enabled;
    });
}

// Clear all data
function clearData() {
    const confirmClear = confirm('Are you sure you want to clear all data? This cannot be undone.');
    
    if (confirmClear) {
        appState.twitterData = [];
        appState.instagramData = [];
        appState.analysisResults = null;
        
        updateDataCounts();
        showToast('All data cleared', 'info');
        logMessage('All data cleared', 'info');
        updateStatus('All data cleared');
        
        // Nothing left to export or draw; updateDataCounts() handled the other buttons
        setResultButtons(false);
        
        // Clear visualizations
        clearVisualizations();
        
        // Clear analysis summary
        if (analysisSummaryEl) {
            analysisSummaryEl.innerHTML = '<p>No analysis results available</p>';
        }
    }
}

// Run sentiment analysis
// Fix for the runAnalysis function to properly handle data
async function postJson(route, body) {
    const response = await fetch(`${SERVER_URL}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return result;
}

// ✅ Final working runAnalysis with progress and batch handling
async function runAnalysis() {
    try {
        const combinedData = [
            ...(Array.isArray(appState.twitterData) ? appState.twitterData : []),
            ...(Array.isArray(appState.instagramData) ? appState.instagramData : [])
          ];
          
      if (!combinedData.length) {
        showToast("No data available for analysis", "warning");
        return;
      }
  
      const progressContainer = document.getElementById("analysis-progress-container");
      const progressText = document.getElementById("analysis-progress-text");
      const progressBar = document.getElementById("analysis-progress-bar");
  
      progressContainer.style.display = "block";
      progressBar.style.width = "0%";
      progressText.textContent = `Analyzing 0 of ${combinedData.length}`;
  
    const batchSize = 100;
    const allResults = [];
    let dbError = null;

    for (let i = 0; i < combinedData.length; i += batchSize) {
    const batch = combinedData.slice(i, i + batchSize);
    const result = await postJson('/analyze', { data: batch });
    allResults.push(...result.data);
    dbError = result.db_error || dbError;

    const completed = Math.min(i + batch.length, combinedData.length);
    const percent = (completed / combinedData.length) * 100;
    progressBar.style.width = `${percent.toFixed(1)}%`;
    progressText.textContent = `Analyzing... (${completed} / ${combinedData.length})`;
    }

  
      // Each batch only knows its own hashtags, so count them over all results
      const hashtagSummary = (await postJson('/trends', { data: allResults })).trends;
      appState.analysisResults = allResults;
      appState.hashtagAnalysis = hashtagSummary;
  
      renderAnalysisReport(allResults);
      renderVisualizationGraphs(allResults, hashtagSummary);
  
      updateStatus("Analysis complete.");
      showToast("Analysis completed successfully", "success");
      setResultButtons(true);
      if (dbError) {
        showToast(dbError, "warning");
        logMessage(dbError, "warning");
      }
  
      progressText.textContent = "Analysis complete.";
      progressBar.style.width = "100%";
      setTimeout(() => {
        progressContainer.style.display = "none";
      }, 3000);
  
    } catch (error) {
      console.error("Analysis error:", error);
      logMessage(`Analysis failed: ${error.message}`, "error");
      document.getElementById("analysis-progress-container").style.display = "none";
      updateStatus("Analysis failed.");
      showToast("Analysis failed: " + error.message, "error");
    }
  }

// Render visualization graphs
function renderVisualizationGraphs(sentimentData, hashtagData) {
    const sentimentCounts = { Positive: 0, Neutral: 0, Negative: 0 };
    sentimentData.forEach(item => {
        sentimentCounts[item.sentiment] = (sentimentCounts[item.sentiment] || 0) + 1;
    });

    const sentimentTotal = Object.values(sentimentCounts).reduce((a, b) => a + b, 0);
    const sentimentContainer = document.getElementById('sentiment-viz');
    sentimentContainer.querySelector(".placeholder-text").style.display = sentimentTotal ? "none" : "block";

    if (sentimentChart) sentimentChart.destroy();
    if (sentimentTotal > 0) {
        sentimentChart = new Chart(sentimentChartEl, {
            type: "doughnut",
            data: {
                labels: Object.keys(sentimentCounts).map(k => `${k} (${sentimentCounts[k]})`),
                datasets: [{
                    data: Object.values(sentimentCounts),
                    backgroundColor: ["#28a745", "#ffc107", "#dc3545"],
                    borderColor: "#fff",
                    borderWidth: 2,
                    hoverOffset: 15
                }]
            },
            options: {
                responsive: true,
                plugins: {
                    title: {
                        display: true,
                        text: "Sentiment Distribution",
                        font: { size: 20, weight: 'bold' }
                    },
                    tooltip: {
                        callbacks: {
                            label: function (context) {
                                const percent = ((context.raw / sentimentTotal) * 100).toFixed(1);
                                return `${context.label}: ${context.raw} (${percent}%)`;
                            }
                        }
                    },
                    legend: { position: 'bottom' }
                },
                animation: {
                    animateScale: true
                }
            }
        });
    }

    const topTags = (hashtagData && hashtagData.top_hashtags) ? hashtagData.top_hashtags.slice(0, 10) : [];
    const hashtagContainer = document.getElementById('hashtags-viz');
    hashtagContainer.querySelector(".placeholder-text").style.display = topTags.length ? "none" : "block";

    if (hashtagChart) hashtagChart.destroy();
    if (topTags.length > 0) {
        hashtagChart = new Chart(hashtagChartEl, {
            type: "bar",
            data: {
                labels: topTags.map(h => `#${h.hashtag}`),
                datasets: [
                    {
                        label: "Mentions",
                        data: topTags.map(h => h.count),
                        backgroundColor: "rgba(0, 123, 255, 0.8)",
                        borderColor: "#0056b3",
                        borderWidth: 1
                    },
                    {
                        label: "Avg Likes",
                        data: topTags.map(h => h.engagement?.avg_likes || 0),
                        backgroundColor: "rgba(40, 167, 69, 0.8)",
                        borderColor: "#1c7430",
                        borderWidth: 1
                    },
                    {
                        label: "Avg Retweets",
                        data: topTags.map(h => h.engagement?.avg_retweets || 0),
                        backgroundColor: "rgba(255, 193, 7, 0.8)",
                        borderColor: "#e0a800",
                        borderWidth: 1
                    },
                    {
                        label: "Avg Replies",
                        data: topTags.map(h => h.engagement?.avg_replies || 0),
                        backgroundColor: "rgba(220, 53, 69, 0.8)",
                        borderColor: "#bd2130",
                        borderWidth: 1
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    title: {
                        display: true,
                        text: 'Top Hashtags Engagement Overview',
                        font: { size: 20, weight: 'bold' }
                    },
                    tooltip: {
                        mode: 'index',
                        intersect: false
                    },
                    legend: {
                        position: 'bottom',
                        labels: {
                            usePointStyle: true
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Hashtag' },
                        ticks: { maxRotation: 45, minRotation: 30 },
                        grid: { display: false }
                    },
                    y: {
                        title: { display: true, text: 'Mentions / average per post' },
                        beginAtZero: true,
                        grace: '8%',
                        grid: { color: "#ddd" }
                    }
                },
                animation: {
                    duration: 1200,
                    easing: 'easeInOutQuart'
                }
            }
        });
    }

    const platformCounts = {};
    sentimentData.forEach(item => {
        const platform = item.platform || 'Unknown';
        platformCounts[platform] = (platformCounts[platform] || 0) + 1;
    });

    const platformContainer = document.getElementById('platforms-viz');
    platformContainer.querySelector(".placeholder-text").style.display = Object.keys(platformCounts).length ? "none" : "block";

    if (platformChart) platformChart.destroy();
    if (Object.keys(platformCounts).length > 0) {
        platformChart = new Chart(platformChartEl, {
            type: "polarArea",
            data: {
                labels: Object.keys(platformCounts).map(p => `${p} (${platformCounts[p]})`),
                datasets: [{
                    data: Object.values(platformCounts),
                    backgroundColor: ["#1da1f2", "#c13584", "#6f42c1", "#fd7e14"],
                    borderColor: "#fff",
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                plugins: {
                    title: {
                        display: true,
                        text: "Platform Distribution",
                        font: { size: 20, weight: 'bold' }
                    },
                    tooltip: {
                        callbacks: {
                            label: function (context) {
                                const total = Object.values(platformCounts).reduce((a, b) => a + b, 0);
                                const percent = ((context.raw / total) * 100).toFixed(1);
                                return `${context.label}: ${context.raw} (${percent}%)`;
                            }
                        }
                    },
                    legend: {
                        position: 'bottom',
                        labels: { usePointStyle: true }
                    }
                },
                animation: {
                    animateRotate: true,
                    animateScale: true
                }
            }
        });
    }

    renderDashboard(sentimentData);
}

// Summary numbers and graphs on the Dashboard tab
function renderDashboard(items) {
    Object.values(dashboardCharts).forEach(chart => chart.destroy());
    dashboardCharts = {};
    const hasData = items.length > 0;
    document.getElementById('dashboard-message').style.display = hasData ? 'none' : 'block';
    document.getElementById('dashboard-summary').innerHTML = !hasData ? '' : dashboard.summary(items)
        .map(([label, value]) => `<div class="stat-tile"><strong>${value}</strong><span>${label}</span></div>`).join('');
    const container = document.getElementById('dashboard-graphs');
    container.innerHTML = '';
    if (!hasData) return;
    for (const [name, emptyText, config] of dashboard.graphs(items)) {
        const box = document.createElement('div');
        box.className = 'dashboard-graph';
        container.appendChild(box);
        if (config) {
            const canvas = document.createElement('canvas');
            canvas.setAttribute('role', 'img');
            canvas.setAttribute('aria-label', config.options.plugins.title.text);
            box.appendChild(canvas);
            dashboardCharts[name] = new Chart(canvas, config);
        } else {
            box.textContent = emptyText;
        }
    }
}

// Chart as PNG. A chart in a closed tab has no size, so draw a copy on its own canvas.
function chartImage(chart) {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 500;
    const { type, data, options } = chart.config;
    const copy = new Chart(canvas, { type, data, options: { ...options, responsive: false, animation: false } });
    const image = copy.toBase64Image();
    copy.destroy();
    return image;
}

// Save the summary, optionally with the charts, as a PDF
async function savePdf(fileName, includeCharts) {
    if (!appState.analysisResults) {
        showToast('No analysis results available', 'error');
        return;
    }
    try {
        updateStatus('Preparing PDF...');
        const charts = includeCharts ? [sentimentChart, hashtagChart, platformChart, ...Object.values(dashboardCharts)].filter(Boolean) : [];
        const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
            body { font-family: 'Segoe UI', sans-serif; }
            h1 { text-align: center; font-size: 22px; }
            .stat-label { display: block; }
            .card-section, .result-item, .tag-card, img { break-inside: avoid; }
            img { display: block; max-width: 100%; max-height: 420px; margin: 20px auto; }
            </style></head><body><h1>📊 Sentiment Analysis Report</h1>
            ${analysisSummaryEl.innerHTML}
            ${charts.map(chart => `<img src="${chartImage(chart)}">`).join('')}
            </body></html>`;
        const savePath = await ipcRenderer.invoke('export-pdf', {
            html,
            defaultPath: path.join(appState.outputDirectory, fileName)
        });
        if (!savePath) {
            updateStatus('Export cancelled');
            return;
        }
        showToast('PDF exported successfully', 'success');
        logMessage(`PDF exported to ${savePath}`, 'info');
        updateStatus('PDF exported');
    } catch (error) {
        showToast(`PDF export failed: ${error.message}`, 'error');
        logMessage(`PDF export failed: ${error.message}`, 'error');
        updateStatus('Export failed');
    }
}

const exportAsPdf = () => savePdf('Analysis_Report.pdf', false);
const generateReport = () => savePdf('comprehensive_report.pdf', true);

// Display analysis summary function (from your code)

// Clear visualizations
function clearVisualizations() {
    renderDashboard([]);
    if (sentimentChart) {
        sentimentChart.destroy();
        sentimentChart = null;
    }
    
    if (hashtagChart) {
        hashtagChart.destroy();
        hashtagChart = null;
    }
    
    if (platformChart) {
        platformChart.destroy();
        platformChart = null;
    }
}

// Refresh visualizations
function refreshVisualizations() {
    if (appState.analysisResults) {
        renderVisualizationGraphs(appState.analysisResults, appState.hashtagAnalysis);
        showToast('Visualizations refreshed', 'info');
    } else {
        showToast('No analysis results available', 'error');
    }
}

// Export chart images
async function exportImages() {
    try {
        if (!sentimentChart && !hashtagChart && !platformChart) {
            showToast('No visualizations available', 'error');
            return;
        }
        
        updateStatus('Exporting chart images...');
        setProgress(30);
        
        // Get directory path from main process
        const result = await ipcRenderer.invoke('show-folder-dialog', {
            title: 'Select Export Directory',
            defaultPath: appState.outputDirectory
        });
        
        if (!result || result.canceled || !result.filePaths[0]) {
            updateStatus('Export cancelled');
            setProgress(0);
            return;
        }
        
        const dirPath = result.filePaths[0];
        
        // Export sentiment chart
        if (sentimentChart) {
            const sentimentDataUrl = chartImage(sentimentChart);
            await ipcRenderer.invoke('save-image', path.join(dirPath, 'sentiment_chart.png'), sentimentDataUrl);
        }
        
        // Export hashtag chart
        if (hashtagChart) {
            const hashtagDataUrl = chartImage(hashtagChart);
            await ipcRenderer.invoke('save-image', path.join(dirPath, 'hashtag_chart.png'), hashtagDataUrl);
        }
        
        // Export platform chart
        if (platformChart) {
            const platformDataUrl = chartImage(platformChart);
            await ipcRenderer.invoke('save-image', path.join(dirPath, 'platform_chart.png'), platformDataUrl);
        }
        
        for (const [name, chart] of Object.entries(dashboardCharts)) {
            await ipcRenderer.invoke('save-image', path.join(dirPath, `dashboard_${name}.png`), chartImage(chart));
        }
        
        showToast('Chart images exported successfully', 'success');
        logMessage(`Chart images exported to ${dirPath}`, 'info');
        updateStatus('Chart images exported successfully');
        setProgress(100);
        
        // Open the directory
        ipcRenderer.send('open-file', dirPath);
        
        // Reset progress after a delay
        setTimeout(() => setProgress(0), 1000);
    } catch (error) {
        showToast(`Image export failed: ${error.message}`, 'error');
        logMessage(`Image export failed: ${error.message}`, 'error');
        updateStatus('Image export failed');
        setProgress(0);
    }
}

function filterLogs() {
    const filter = logFilterEl.value;
    const logItems = logContentEl.querySelectorAll('.log-item');

    logItems.forEach(item => {
        const itemType = item.classList.contains('info') ? 'info'
                      : item.classList.contains('error') ? 'error'
                      : item.classList.contains('warning') ? 'warning'
                      : 'info';

        if (filter === 'all' || filter === itemType) {
            item.style.display = 'block';
        } else {
            item.style.display = 'none';
        }
    });
}

// Enhance setProgress with animation
function setProgress(value) {
    if (!progressBarEl) return;

    progressBarEl.style.transition = 'width 0.5s ease';
    progressBarEl.style.width = `${value}%`;

    if (value === 0) {
        progressBarEl.parentElement.classList.add('hidden');
    } else {
        progressBarEl.parentElement.classList.remove('hidden');
    }
}

async function waitForServer() {
    await checkServerStatus();
    if (appState.serverStatus !== 'connected') setTimeout(waitForServer, 3000);
}

// Check Flask server status
async function checkServerStatus() {
    updateServerStatus('checking');
    try {
        const response = await fetch(`${SERVER_URL}/ping`, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' }
        });
        
        if (response.ok) {
            updateServerStatus('connected');
            appState.serverStatus = 'connected';
            logMessage('Flask server is running and connected', 'info');
        } else {
            updateServerStatus('error');
            appState.serverStatus = 'error';
            logMessage('Flask server returned an error response', 'error');
        }
    } catch (error) {
        updateServerStatus('disconnected');
        // Log only the change, not every retry
        if (appState.serverStatus !== 'disconnected') {
            logMessage('Waiting for the Flask server to start...', 'info');
        }
        appState.serverStatus = 'disconnected';
    }
}

// Minor toast fade-in
function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.style.opacity = 0;

    toast.innerHTML = `
        <div class="toast-content">
            <i class="fas ${type === 'success' ? 'fa-check-circle' : type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle'}"></i>
            <span>${escapeHtml(message)}</span>
        </div>
        <button class="close-toast">&times;</button>
    `;

    toastContainer.appendChild(toast);
    setTimeout(() => { toast.style.opacity = 1; }, 10);

    toast.querySelector('.close-toast').addEventListener('click', () => {
        toast.style.opacity = 0;
        setTimeout(() => toast.remove(), 300);
    });

    setTimeout(() => {
        if (toast.parentNode) {
            toast.style.opacity = 0;
            setTimeout(() => toast.remove(), 300);
        }
    }, 5000);
}

// Extra: Insert CSS into document head dynamically
const style = document.createElement('style');
style.textContent = `
.blinking {
  animation: blinking 1s infinite;
}
@keyframes blinking {
  50% { opacity: 0; }
}
.loading {
  opacity: 0.6;
  cursor: wait;
  pointer-events: none;
}
`;
document.head.appendChild(style);

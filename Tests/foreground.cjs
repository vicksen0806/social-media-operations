const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname,'..','video-draft.js'), 'utf8');
let active = false;
let activeTab;
const shown = [];
const tabs = [];
const tokens = {tiktok: 'a', youtube: 'b', instagram: 'c', facebook: 'd'};
const port = {pendingPreview: false, allowBackground: false, instagramNeedsFocus: false, coverReceived: false};
const events = [];
function tabFor(address) {
    let url = address;
    return {
        get url() { return () => url; },
        set url(value) { url = value; },
        index() { return tabs.indexOf(this) + 1; }
    };
}
const host = {
    tabs: Object.assign(() => tabs, {
        push(tab) { tabs.push(tab); },
        whose(filter) { return () => tabs.filter(tab => tab.url() === filter.url); }
    }),
    id: () => 1,
    index: () => 1,
    name: () => 'First Account — work',
    get currentTab() { return () => activeTab; },
    set currentTab(value) { shown.push(value.url()); activeTab = value; }
};
tabs.push(tabFor('https://example.test/'));
activeTab = tabs[0];
const safari = {
    windows: Object.assign(() => [host], {id: () => [1], byId: () => host}),
    Tab: ({url}) => tabFor(url),
    frontmost: () => active,
    activate() { active = true; },
    doJavaScript(code, {in: tab}) {
        const mode = code.includes('transfer.receive') ? 'chunk' : code.match(/,mode="([^"]+)"/)?.[1];
        if (!mode) return true;
        if (mode === 'retry-instagram-page') { port.reloads++; return 'reloading'; }
        if (mode === "begin" && port.errorPage > 0) return "tiktok-load-error";
        if (mode === "retry-tiktok-page") {port.errorPage--;port.clicked++;return "retrying";}
        if (mode === "begin" && port.slow) {
            if (port.slow.focus && tab !== activeTab) return "tiktok-empty-page";
            if (port.now() < port.slow.until) return port.slow.status;
        }
        if (mode === "begin" && port.emptyTikTok) return "tiktok-empty-page";
        if (mode === "retry-empty-page") { port.emptyRetries++; port.reloadedAt=port.now(); port.emptyTikTok=false; return "reloading"; }
        if (mode === 'begin' && port.loadErrors > 0) {
            port.loadErrors--;
            return 'instagram-load-error';
        }
        if (mode === 'verify-passive' && port.lostFocus > 0) return 'caption-topics-editable';
        if (mode === "caption-topics" && port.lostFocus === 0) {
            if (port.recordTopicWork) {
                port.topicAttempts++;
                if (port.topicAttempts === 1) return 'caption-topics-yield';
            }
            return "caption-topics-ready";
        }
        if (mode === 'caption-topics' && port.lostFocus > 0) {
            port.lostFocus--;
            return 'caption-topics-inactive';
        }
        events.push([mode, tab.url(), tab === activeTab]);
        if (mode === 'probe-reusable' || mode === 'probe') return tab === port.resume ? 'owned' : 'other';
        if (tab.url().includes('creator.xiaohongshu.com')) {
            if (['domestic-upload-focus', 'domestic-upload-started', 'cover-available'].includes(mode)) return 'available';
            if (mode === 'verify-passive' && port.uploadTicks-- > 0) return 'editable';
            if (mode === 'cover-begin' && port.xhsStatus) return port.xhsStatus;
        }
        if (mode === 'begin') return 'transfer';
        if (mode === 'chunk') return 'received';
        if (mode === 'upload') {
            port.pendingPreview = tab.url().includes('facebook.com') && !port.allowBackground && tab !== activeTab;
            return 'submitted';
        }
        if (mode === 'facebook-handoff-ready' || mode === 'instagram-handoff-ready') return tab === activeTab ? 'available' : 'wait';
        if (mode === 'instagram-upload-started') return 'available';
        if (mode === 'facebook-upload-started') {
            if (tab === activeTab) port.pendingPreview = false;
            return port.pendingPreview ? 'wait' : 'available';
        }
        if (mode === 'verify-passive') {
            if (port.changed && tab === port.resume) return 'needs-edit';
            if (port.uploadPending && tab.url().includes('studio.youtube.com')) return 'editable';
            if (tab.url().includes('instagram.com') && port.instagramNeedsFocus) return 'instagram-preview-stalled';
            return port.pendingPreview ? 'editable' : 'ready';
        }
        if (mode === 'instagram-review-ready') {
            if (tab === activeTab) port.instagramNeedsFocus = false;
            return port.instagramNeedsFocus ? 'wait' : 'available';
        }
        if (mode === "reel-review-status" || mode === "manual-post-ready") {
            if (port.reelDelay > 0) { port.reelDelay--; return "button"; }
            return port.reelFocus && activeTab !== tab ? "preview" : "available";
        }
        if (mode === 'youtube-prepare') { port.prepared = tab; return 'prepared'; }
        if (mode === 'youtube-prepared') return port.prepared === tab ? '{}' : 'changed';
        if (mode === 'caption-topics-readback') return 'caption-topics-ready';
        if (mode === 'youtube-cover-step') {
            if (port.uploadPending) return 'uploading';
            return port.now() < port.processingUntil ? 'wait' : 'available';
        }
        if (mode === 'cover-begin') {
            if (port.youtubeCoverMissing && tab.url().includes('studio.youtube.com')) return 'wait';
            if (tab === port.prepared) return 'buffered';
            return port.coverReceived ? 'finish' : 'transfer 0';
        }
        if (mode === 'cover-chunk') return 'received';
        if (mode === 'cover-upload') { port.coverReceived = true; return 'submitted'; }
        if (mode === 'cover-check') {
            if (!port.coverReceived) return 'unavailable';
            if (port.wrong || (port.late && !port.final)) return 'wait';
            port.accepted = true;
            return 'accepted';
        }
        if (mode === 'cover-finish') return port.accepted ? 'confirmed' : 'wait';
        if (mode === 'youtube-publish-screen') {port.final = true; return 'ready';}
        return '';
    }
};
function run(platform, presentation, token = tokens[platform], covers = [], options = {}) {
    let now = 0; port.now=()=>now; port.accepted = port.coverReceived = port.final = false;
    let read = false;
    const payload = JSON.stringify({platform, size: 1, videoPath: '/media', body: 'Copy', fileName: 'test.mp4', covers, ...options});
    const $ = () => ({writeToFileAtomicallyEncodingError() {}});
    $.NSString = {stringWithContentsOfFileEncodingError: path => ({isNil: () => false, value: path === '/data' ? payload : ''})};
    $.NSUTF8StringEncoding = 4;
    $.NSFileManager = {defaultManager: {fileExistsAtPath: () => false}};
    $.NSFileHandle = {
        fileHandleForUpdatingAtPath: () => ({isNil: () => false, fileDescriptor: 1}),
        fileHandleForReadingAtPath: () => ({isNil: () => false, readDataOfLength() {
            const length = read ? 0 : 1;
            read = true;
            return {length, base64EncodedStringWithOptions: () => ({value: 'AA=='})};
        }})
    };
    $.flock = (_,op) => op === 6 && now < (port.occupiedUntil || 0) ? 1 : 0;
    const sandbox = { $, ObjC: {import() {}, unwrap: item => item.value, bindFunction() {}},
        Application: () => safari, Date: {now:()=> now}, delay: seconds => {now += seconds * 1000;} };
    return vm.runInNewContext(source + '\nrun(args)', {...sandbox,
        args: ['/data', '/code/video-fill.js', token.repeat(64), 'First Account', 'normal', '/stop', '/lock', presentation]});
}
assert.equal(run('tiktok', 'foreground'), 'READY');
assert.match(activeTab.url(), /tiktokstudio/);
const primary = activeTab;
assert.equal(run('youtube', 'background'), 'READY');
assert.equal(run('instagram', 'background'), 'READY');
assert.equal(run('facebook', 'background'), 'READY');
assert.equal(activeTab, primary);
assert.equal(shown.length, 5);
const uploads = events.filter(([mode])=>mode === 'upload');
assert.equal(uploads.length, 4);
assert.deepEqual(uploads.map(row=>row[2]), [true, false, true, true]);
assert.equal(run('facebook', 'background', 'e'), 'READY');
assert.equal(activeTab, primary);
assert.equal(events.filter(([mode, url])=>mode==='upload' && url.includes('facebook.com')).length, 2);
assert.equal(shown.at(-1), primary.url());
assert.equal(shown.length, 7);
port.instagramNeedsFocus = true;
assert.equal(run('instagram', 'background','f'), 'READY');
assert.equal(activeTab, primary);
assert.equal(events.filter(([mode])=>mode==='instagram-review-ready').length, 1);
assert.equal(run('facebook', 'background', '9', [{ratio:'9:16', bytes:'AA=='}]), 'READY');
assert.equal(activeTab, primary);
assert.deepEqual(events.filter(([mode])=>mode==='cover-upload').map(row=>row[2]), [true]);
port.youtubeCoverMissing = true;
assert.match(run('youtube', 'background', '8', [{ratio:'9:16', bytes:'AA=='}]), /封面入口尚未就绪/);
assert.equal(port.final, false);
assert.equal(events.some(([mode])=>/^(?:post|publish|submit)$/.test(mode)), false);
console.log('PASS: first-tab focus, all four handoffs, Facebook foreground handoff and immediate focus restore, one Instagram preview wake, focused Facebook cover handoff, no duplicate handoff, and no final submit.');

console.log('PASS: YouTube publication-ready is READY when scheduling is off; missing picker leaves Details open.');

port.youtubeCoverMissing = false;
for (const [token,late,wrong] of [['1',false,false],['2',true,false],['3',true,true]]) {
    port.late = late; port.wrong = wrong;
    const offset = events.length;
    assert.equal(run('youtube','background',token,[{ratio:'9:16',bytes:'AA=='}]), wrong ? 'REVIEW_COVER':'READY');
    const steps=events.slice(offset);
    assert.equal(steps.filter(row=>row[0]==='cover-upload').length,1);
    assert.ok(steps.find(row=>row[0]==='cover-upload')[2]);
    assert.equal(activeTab,primary);
    assert.equal(steps.some(([m])=>/^(?:post|publish|submit)$/.test(m)),false);
}
console.log('PASS: early, late and wrong YouTube images, exactly one upload with focus restored');

// A sibling can hold the Safari lock longer than the old 75-second cutoff.
// The cover must be confirmed before the driver leaves Details for Visibility.
port.occupiedUntil = 180000;
port.late = port.wrong = false;
const start = events.length;
assert.equal(run('youtube','background','4',[{ratio:'9:16',bytes:'AA=='}]),'READY');
const retried=events.slice(start).map(([mode])=>mode);
assert.equal(retried.filter(m=>m==='cover-upload').length,1);
assert.equal(retried.filter(m=>m==='upload').length,1);
assert.ok(retried.indexOf('cover-upload')<retried.indexOf('youtube-publish-screen'));
assert.equal(activeTab,primary);

port.reloads = 0;
port.loadErrors = 1;
port.lostFocus = 1;
const recoverStart = events.length;
assert.equal(run('instagram','background','5'), 'READY');
const recovered = events.slice(recoverStart);
assert.equal(port.reloads, 1);
assert.equal(recovered.filter(([mode])=>mode==='upload').length,1);
assert.equal(port.lostFocus,0);
assert.equal(activeTab,primary);
port.loadErrors = 10;
const persistentStart = events.length;
assert.match(run('instagram','background','6'), /Instagram 投稿页加载失败/);
assert.equal(port.reloads,2);
assert.equal(events.slice(persistentStart).some(([m])=>m==='upload'),false);

port.loadErrors = 0;
port.emptyTikTok = true;
port.emptyRetries = 0;
const blankStart = events.length;
assert.equal(run('tiktok','background','7'), 'READY');
assert.equal(port.emptyRetries,1);
assert.equal(events.slice(blankStart).filter(([m])=>m==='upload').length,1);

// Safari can require several polls to focus after every foreground handoff.
// Do not exhaust the retry budget in the first few polls or abandon the tail.
port.lostFocus = 55;
const resumeStart = events.length;
assert.equal(run('tiktok','background','0'), 'READY');
assert.equal(port.lostFocus,0);
assert.equal(events.slice(resumeStart).filter(([m])=>m==='upload').length,1);
assert.equal(events.slice(resumeStart).some(([m])=>m==='caption-topics-restore'),false);
port.lostFocus = Infinity;
const pauseStart = events.length;
assert.match(run('tiktok','background','a'),/失去焦点/);
assert.equal(events.slice(pauseStart).some(([m])=>m==='caption-topics-restore'),false);

port.lostFocus = 0;
port.occupiedUntil = 0;
const test = require('node:test');
for (const [id, name, status, until, retries] of [
    ['b', 'still parsing', 'tiktok-loading', 27000, 0],
    ['c', 'mounted 22s after reload', 'tiktok-empty-page', 35000, 1],
    ['8', 'slow initial navigation across several uploads', 'tiktok-loading', 91000, 0],
    ['9', 'picker mounts late after the old-draft banner', 'open-composer', 123000, 0],
    ['d', 'stalled permanently', 'tiktok-empty-page', Infinity, 1]
]) test('TikTok intake: ' + name, () => {
    const offset = events.length;
    port.emptyRetries = 0;
    port.slow = {until, status};
    const result = run('tiktok', 'background', id);
    assert.equal(port.emptyRetries, retries);
    if (until === Infinity) {
        assert.match(result, /上传控件超时/);
        assert.ok(port.now() - port.reloadedAt >= 180000 && port.now() < 204000);
    } else assert.equal(result, 'READY');
    assert.equal(events.slice(offset).filter(([m])=>m==='upload').length, Number(until !== Infinity));
    assert.equal(activeTab, primary);
    port.slow = null;
});

test('TikTok waits for foreground contention without reloading or duplicating handoff', () => {
    port.occupiedUntil = 60000;
    port.slow = {until:0,focus:true};
    port.emptyRetries = 0;
    const offset = events.length;
    assert.equal(run('tiktok','background','e'), 'READY');
    assert.equal(port.emptyRetries, 0);
    for (const mode of ['begin','chunk','upload']) assert.equal(events.slice(offset).filter(([m])=>m===mode).length,1);
    assert.equal(activeTab, primary);
    port.slow = null;
    port.occupiedUntil = 0;
});

for (const [name, delay, focus] of [['brief remount',3,false],['requires focus',0,true],['missing Post',Infinity,false]]) {
    test('Facebook final page: ' + name, () => {
        port.slow = null;
        port.occupiedUntil = 0;
        port.reelDelay = delay;
        port.reelFocus = focus;
        const offset = events.length;
        const result = run('facebook','background', ['1','2','3'][[3,0,Infinity].indexOf(delay)]);
        if (delay === Infinity) assert.match(result, /核对 Facebook 最终填稿页.*发布按钮暂不可用/);
        else assert.equal(result,'READY');
        const steps = events.slice(offset);
        assert.equal(steps.filter(([mode])=>mode==='upload').length,1);
        assert.equal(steps.some(([mode])=>/^(post|publish|submit|schedule)$/.test(mode)),false);
        assert.equal(activeTab,primary);
    });
}

for (const [id, failures] of [['3',1],['4',2],['5',3]]) {
    test('TikTok platform Retry page, consecutive failures: '+failures,()=>{
        const offset=events.length;
        port.errorPage=failures;
        port.clicked=0;
        const result=run('tiktok','background',id);
        if (failures>2) assert.match(result,/Something went wrong/);
        else assert.equal(result,"READY");
        assert.equal(port.clicked,Math.min(2,failures));
        assert.equal(events.slice(offset).filter(([mode])=>mode==='upload').length,Number(failures<=2));
        port.errorPage=0;
    });
}

const youtubeBatch = pass => run('youtube', 'background', '7', [{ratio:'9:16',bytes:'AA=='}],
    {youtubePass:pass, topics:['example']});
for (const phase of ['upload', 'processing']) test('YouTube yields during ' + phase + ' and finishes the exact tab last', () => {
    const start = events.length;
    port.uploadPending = phase === 'upload';
    port.processingUntil = 240000;
    assert.equal(youtubeBatch('prepare'), 'YOUTUBE_PENDING');
    assert.ok(port.now() < 3000);
    const first = events.slice(start).map(([mode]) => mode);
    assert.ok(first.includes('caption-topics-readback'));
    assert.ok(first.indexOf('caption-topics-readback') < first.indexOf('youtube-prepare'));
    assert.equal(first.includes('cover-upload'), false);
    assert.equal(first.includes('youtube-publish-screen'), false);
    port.uploadPending = false;
    port.reelDelay = 0;
    assert.equal(run('facebook','background','f'), 'READY');
    port.resume = port.prepared;
    const count = tabs.length;
    const at = events.length;
    assert.equal(youtubeBatch('finish'), 'READY');
    const final = events.slice(at);
    assert.equal(tabs.length, count);
    assert.ok(port.now() >= 240000);
    assert.equal(final.some(([mode]) => ['begin','upload','chunk','verify','caption-topics','youtube-prepare','cover-chunk','publish'].includes(mode)), false);
    assert.equal(final.filter(([mode]) => mode === 'cover-upload').length, 1);
    assert.ok(final.filter(([mode]) => ['youtube-cover-step','cover-check'].includes(mode)).every(row => !row[2]));
    assert.equal(activeTab, primary);
    port.processingUntil = 0;
    port.resume = null;
});
for (const cause of ['missing','changed','timeout']) test('YouTube deferred ' + cause + ' never uploads or advances', () => {
    port.processingUntil = Infinity;
    assert.equal(youtubeBatch('prepare'), 'YOUTUBE_PENDING');
    port.resume = cause === 'missing' ? null : port.prepared;
    port.changed = cause === 'changed';
    if (port.changed) port.processingUntil = 0;
    const count = tabs.length, offset = events.length;
    const result = youtubeBatch('finish');
    assert.match(result, {missing:/找不到原 YouTube/, changed:/原稿已变化/, timeout:/保留详情页/}[cause]);
    assert.equal(tabs.length, count);
    assert.equal(events.slice(offset).some(([mode]) => ['begin','chunk','upload','cover-upload','youtube-publish-screen'].includes(mode)), false);
    port.changed = false;
    port.processingUntil = 0;
    port.resume = null;
});

test('A busy foreground and a yielded topic query cannot be mistaken for completed YouTube copy', () => {
    port.topicAttempts = 0;
    port.recordTopicWork = true;
    port.uploadPending = true;
    port.occupiedUntil = 3000;
    assert.equal(youtubeBatch('prepare'), 'YOUTUBE_PENDING');
    assert.equal(port.topicAttempts, 2);
    assert.ok(port.now() >= 3000);
    port.occupiedUntil = 0;
    port.recordTopicWork = false;
    port.uploadPending = false;
});

test('XHS waits for the video before opening the cover editor and sending a single file', () => {
    port.uploadTicks = 3;
    const offset = events.length;
    assert.equal(run('xiaohongshu', 'foreground', 'a', [{ratio:'3:4',bytes:'AA=='}]), 'READY');
    const steps = events.slice(offset).map(row => row[0]);
    assert.equal(steps.filter(step => step === 'verify-passive').length, 4);
    assert.ok(steps.indexOf('cover-begin') > steps.lastIndexOf('verify-passive'));
    assert.equal(steps.filter(step => step === 'cover-upload').length, 1);
    assert.equal(steps.filter(step => step === 'upload').length, 1);
});
test('XHS retains an uncertain receipt for manual review and identifies a missing uploader', () => {
    for (const status of ['cover-recheck', 'cover-input-missing', 'cover-input-ambiguous']) {
        port.xhsStatus = status;
        const offset = events.length;
        const result = run('xiaohongshu', 'foreground', 'b', [{ratio:'3:4',bytes:'AA=='}]);
        if (status === 'cover-recheck') assert.equal(result, 'REVIEW_COVER');
        else assert.match(result, status === 'cover-input-missing' ? /没有找到可用/ : /多个/);
        assert.doesNotMatch(result, /悬停/);
        assert.equal(events.slice(offset).some(([mode]) => ['cover-upload','cover-chunk','publish','submit'].includes(mode)), false);
    }
    delete port.xhsStatus;
});

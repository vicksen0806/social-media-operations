(() => {
    const visible = e => e.getClientRects().length > 0;
    const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
    const scope = dialogs.find(e=>e.querySelector('[data-testid="tweetTextarea_0"][contenteditable="true"]')) || document;
    const fields = [...scope.querySelectorAll('[data-testid="tweetTextarea_0"][contenteditable="true"]')].filter(visible);
    if (fields.length!==1) throw Error("请在 X 打开一个空白发帖框。");
    const field=fields[0];
    const normalize=s=>s.replace(/\r\n?/g,"\n").replace(/\u00a0/g," ").trim();
    const lines=[...field.querySelectorAll('[data-block=true]')];
    const body=normalize(lines.length?lines.map(e=>e.textContent).join("\n"):field.innerText);
    const files=[...scope.querySelectorAll('input[type=file][data-testid=fileInput]')];
    const attachments=scope.querySelector('[data-testid=attachments]');
    const photos=attachments ? [...attachments.querySelectorAll('[data-testid=mediaImage], img')].filter(e=>e.tagName==='IMG'||!e.querySelector('img')) : [];
    const submit=scope.querySelector('[data-testid=tweetButton], [data-testid=tweetButtonInline]');
    const busy=attachments?.querySelector('[role=progressbar]');
    if (!window.__cwXStarted && (body||attachments?.childElementCount)) throw Error("X 编辑器已有内容，已保留。请先检查这份草稿。");
    const tags = [...draft.body.matchAll(/#[\p{L}\p{M}\p{N}_]+/gu)].map(match => topicMatching.name(match[0]));
    const plan = captionTopics.plan(draft.body, tags, false);
    if(window.__cwXStarted) {
        if (plan && (window.__cwXTopics || captionTopics.compare(body) === captionTopics.compare(plan.initial))) {
            const flow = window.__cwXTopics ||= {};
            const result = captionTopics.step(field, plan, flow, body, {platform: "x", visible,
                enabled: node => !node.matches(':disabled,[aria-disabled="true"]')});
            if (result === "wait") return "pending";
            if (result !== "caption-topics-ready" && !result.startsWith("caption-topics-review ")) {
                throw Error("请在 Safari 核对 X 草稿的话题与正文。");
            }
        } else if (body && body!==normalize(draft.body)) throw Error("X 草稿正文和项目不同，请在网页核对。");
        if (photos.length===draft.count && !busy && submit && !submit.disabled && submit.getAttribute('aria-disabled')!=='true') return "ready";
        return "pending";
    }
    if(mode==="inspect")return "empty";
    if(mode!=="fill"||!window.__cwXImage)throw Error("X 编辑器未就绪。");
    if(draft.count) {
        if(files.length!==1)throw Error("X 图片入口没有就绪。");
        const data=new DataTransfer();
        JSON.parse(window.__cwXImage).forEach((image,i)=>data.items.add(new File([Uint8Array.from(atob(image),c=>c.charCodeAt(0))],"image-"+(i+1)+".png",{type:"image/png"})));
        files[0].files=data.files;
        files[0].dispatchEvent(new Event("change",{bubbles:true}));
    }
    delete window.__cwXImage;
    window.__cwXStarted=true;
    field.focus();
    const selection=getSelection(),range=document.createRange();
    range.selectNodeContents(field);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    const clipboard=new DataTransfer();
    clipboard.setData("text/plain",plan?.initial ?? draft.body);
    field.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:clipboard}));
    return "pending";
})()

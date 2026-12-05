// Runs only in the verified First or Second Account creator editor.
(() => {
    const upload = document.querySelector('.ant-upload-list-picture-card');
    const title = document.querySelector('input[placeholder*="请输入标题"]');
    const body = document.querySelector('textarea[placeholder*="写正文"]');
    if (!upload || !title || !body) return {ready:false};
    const items = [...upload.querySelectorAll('.ant-upload-list-item')];
    if (items.some(el => el.classList.contains('ant-upload-list-item-error'))) throw Error("闲鱼图片上传失败，请检查登录状态和网页提示");
    const files = [...upload.querySelectorAll('input[type=file]')];
    const done = items.filter(el => el.classList.contains('ant-upload-list-item-done')).length;
    const uploading = !!upload.querySelector('.anticon-spin,.ant-upload-list-item-uploading');
    const state = window.__cwXianyuDraft;
    const same = state && state.token === token;
    const blank = !state && !uploading && !items.length && !title.value && !body.value;
    // A new user-initiated attempt can resend a file the site rejected without adding a row.
    if (action === "resume" && same && !uploading && state.sent === done+1 &&
        items.length === done && !title.value && !body.value) state.sent = done;
    if (action === "status" || action === "resume") return {ready:true,blank:!!blank,owned:!!same,done,total:items.length,sent:same?state.sent:0,confirmed:!!(same && state.confirmed)};
    if (action === "claim") {
        if (!same && !blank) throw Error("这篇闲鱼帖子已有内容，请先检查");
        if (!same) window.__cwXianyuDraft = {token,sent:0,confirmed:false,count:draft.count};
        return true;
    }
    if (!same) throw Error("闲鱼帖子已切换，请重试");
    if (action === "upload") {
        if (files.length!==1 || done!==index || items.length!==index || state.sent!==index || title.value || body.value) throw Error("闲鱼上传列表发生变化，请核对");
        const binary = atob(state.chunks.join(''));
        delete state.chunks;
        const bytes = Uint8Array.from(binary,c=>c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes],filename,{type:'image/png'}));
        files[0].files=dt.files;
        state.sent=index+1;
        files[0].dispatchEvent(new Event('change',{bubbles:true}));
        return true;
    }
    if (done!==draft.count || items.length!==draft.count) throw Error("闲鱼页面未确认全部配图已上传");
    function put(el,value) {
        if (el.value===value) return;
        if (el.value) throw Error("帖子已有手动编辑，请在闲鱼页面核对");
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
    }
    if (action==="write") {
        if ((title.value && title.value!==draft.title) || (body.value && body.value!==draft.body)) throw Error("闲鱼文案已有改动，已保留");
        put(title,draft.title);put(body,draft.body);
        return true;
    }
    if (action==="verify") {
        state.confirmed = title.value===draft.title && body.value===draft.body;
        return state.confirmed;
    }
})()

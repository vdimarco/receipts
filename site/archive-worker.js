// Fixed first-party code only. Treat the selected file as untrusted data.
"use strict";
importScripts("archive-model.js", "archive-zip.js");
// Only this page's own fixed messages are shown, never text from the file.
const own = e => e instanceof Error && /^(?:This |No post |A post |The post )/.test(e.message) ? e.message : undefined;
self.onmessage = async ({data:{file, handle, ids, days}}) => {
  try {
    self.postMessage(await ReceiptsArchive.screenFile(file, handle, Date.now(), ids, days));
  } catch (e) {
    self.postMessage({error:true, message:own(e)});
  }
};

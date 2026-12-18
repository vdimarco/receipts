// Fixed first-party code only. Treat the selected file as untrusted data.
"use strict";
importScripts("archive-model.js");
self.onmessage = async ({data:{file, handle, ids, days}}) => {
  try {
    const text = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
    self.postMessage(ReceiptsArchive.screen(text, handle, Date.now(), ids, days));
  } catch {
    self.postMessage({error:true});
  }
};

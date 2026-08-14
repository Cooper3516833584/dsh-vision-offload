// dsh-vision-offload — client half (persistent DSH web bundle)
//
// Codex-style image fallback for a text-only main model. Intercepts PASTE and
// DROP of image files before the composer's image-admission path, POSTs the
// bytes to the host route `/vision-offload` (see lib/index.js), and APPENDS a
// short "[图片附件] <path>" marker to the draft WITHOUT auto-submitting. The
// user then types their own prompt and sends normally; the message stays pure
// text, so it never trips the "model does not support images" rejection.
// A removable thumbnail strip is rendered in `conversation.input.dock`.
window.__ModuleLoader__.load({
  id: "dsh-vision-offload",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    var React = require("react");

    function apply(ctx) {
      const slots = ctx.get("slots");
      if (slots === undefined) return;

      const readAsBase64 = async (file) => {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000; // avoid argument-list overflow on large images
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
      };

      const isImage = (file) => !!(file && (file.type === "" || file.type.indexOf("image/") === 0));

      const offload = async (b64, name) => {
        const res = await fetch("/vision-offload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ b64, name }),
        });
        if (!res.ok) {
          let message = "vision-offload failed";
          try { const j = await res.json(); if (j && j.error) message = j.error; } catch (e) { /* ignore */ }
          throw new Error(message);
        }
        return res.json();
      };

      function VisionPreviews(props) {
        const inputActions = props && props.inputActions;
        const useInput = props && props.useInput;
        const draft = typeof useInput === "function" ? useInput(function (s) { return s.draft; }) : "";
        const imagesState = React.useState([]);
        const images = imagesState[0];
        const setImages = imagesState[1];

        const draftRef = React.useRef(draft);
        draftRef.current = draft;
        const imagesRef = React.useRef(images);
        imagesRef.current = images;

        // Prune thumbnails whose marker has left the draft (sent or deleted).
        React.useEffect(() => {
          const gone = imagesRef.current.filter(function (img) { return draft.indexOf(img.path) === -1; });
          if (gone.length === 0) return;
          gone.forEach(function (img) {
            if (img.previewUrl) { try { URL.revokeObjectURL(img.previewUrl); } catch (e) { /* ignore */ } }
          });
          setImages(function (prev) { return prev.filter(function (img) { return draft.indexOf(img.path) !== -1; }); });
        }, [draft]);

        // Register the paste/drop capture listeners.
        React.useEffect(() => {
          if (!inputActions || typeof inputActions.setDraft !== "function") return;

          const handleFile = (file) => {
            if (!file) return;
            readAsBase64(file).then(async (b64) => {
              try {
                const result = await offload(b64, file.name || "image.png");
                if (!result || typeof result.path !== "string") throw new Error("vision-offload returned no path");
                const name = file.name || "image";
                const previewUrl = (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") ? URL.createObjectURL(file) : "";
                setImages(function (prev) { return prev.concat([{ path: result.path, name: name, previewUrl: previewUrl }]); });
                const marker = "[图片附件: " + name + "] " + result.path + "（请用 vision 技能读取此图片文件）\n";
                const current = typeof draftRef.current === "string" ? draftRef.current : "";
                inputActions.setDraft(current.length > 0 ? current + "\n" + marker : marker);
              } catch (error) {
                console.error("vision-offload failed", error);
              }
            }).catch((error) => console.error("vision-offload read failed", error));
          };

          const onPaste = (event) => {
            const cd = event.clipboardData;
            if (!cd || !cd.items) return;
            const images = [];
            for (let i = 0; i < cd.items.length; i++) {
              const item = cd.items[i];
              if (!item || item.kind !== "file") continue;
              const f = item.getAsFile ? item.getAsFile() : null;
              if (isImage(f)) images.push(f);
            }
            if (images.length === 0) return;
            event.preventDefault();
            event.stopPropagation();
            handleFile(images[0]);
          };

          const onDrop = (event) => {
            const dt = event.dataTransfer;
            if (!dt) return;
            const images = [];
            if (dt.files) {
              for (let i = 0; i < dt.files.length; i++) {
                if (isImage(dt.files[i])) images.push(dt.files[i]);
              }
            }
            if (images.length === 0 && dt.items) {
              for (let i = 0; i < dt.items.length; i++) {
                const item = dt.items[i];
                if (item && item.kind === "file") {
                  const f = item.getAsFile ? item.getAsFile() : null;
                  if (isImage(f)) images.push(f);
                }
              }
            }
            if (images.length === 0) return;
            event.preventDefault();
            event.stopPropagation();
            handleFile(images[0]);
            // The composer's bubble onDrop (which resets its drag overlay) never
            // runs after stopPropagation; nudge its `dragend` reset listener.
            try { window.dispatchEvent(new Event("dragend")); } catch (e) { /* ignore */ }
          };

          document.addEventListener("paste", onPaste, true);
          document.addEventListener("drop", onDrop, true);
          return () => {
            document.removeEventListener("paste", onPaste, true);
            document.removeEventListener("drop", onDrop, true);
          };
        }, [inputActions]);

        const removeImage = (path) => {
          const target = imagesRef.current.find(function (img) { return img.path === path; });
          if (target && target.previewUrl) { try { URL.revokeObjectURL(target.previewUrl); } catch (e) { /* ignore */ } }
          setImages(function (prev) { return prev.filter(function (img) { return img.path !== path; }); });
          const current = typeof draftRef.current === "string" ? draftRef.current : "";
          const cleaned = current.split("\n").filter(function (line) { return line.indexOf(path) === -1; }).join("\n");
          if (cleaned !== current && inputActions && typeof inputActions.setDraft === "function") inputActions.setDraft(cleaned);
        };

        if (images.length === 0) return null;

        const thumbs = images.map(function (img) {
          const thumb = img.previewUrl
            ? React.createElement("img", {
                src: img.previewUrl,
                alt: img.name,
                style: { width: "48px", height: "48px", objectFit: "cover", borderRadius: "6px", border: "1px solid rgba(128,128,128,0.35)", display: "block" },
              })
            : React.createElement("div", {
                style: { width: "48px", height: "48px", display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(128,128,128,0.15)", borderRadius: "6px", fontSize: "11px", color: "#888" },
              }, img.name.slice(0, 8));

          const btn = React.createElement("button", {
            type: "button",
            onClick: function () { removeImage(img.path); },
            title: "移除图片",
            "aria-label": "移除图片",
            style: { position: "absolute", top: "-6px", right: "-6px", width: "18px", height: "18px", borderRadius: "50%", border: "1px solid rgba(128,128,128,0.5)", background: "rgba(30,30,30,0.85)", color: "#fff", fontSize: "12px", lineHeight: "16px", textAlign: "center", padding: "0", cursor: "pointer" },
          }, "×");

          const caption = React.createElement("div", {
            style: { fontSize: "11px", color: "#999", maxWidth: "48px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: "3px" },
          }, img.name);

          const box = React.createElement("div", {
            style: { position: "relative", display: "inline-flex", flexDirection: "column", alignItems: "center" },
          }, thumb, btn, caption);

          return React.createElement("div", { key: img.path }, box);
        });

        return React.createElement("div", {
          style: {
            boxSizing: "border-box",
            width: "calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))",
            maxWidth: "calc(var(--dsh-composer-card-max-width) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))",
            margin: "0 auto",
            padding: "4px var(--dsh-composer-dock-inset) 6px",
          },
        },
          React.createElement("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "10px" } }, thumbs),
        );
      }

      slots.inject("conversation.input.dock", () => slots.register(
        { name: "conversation.input.dock", id: "vision-previews", order: 30 },
        (props) => React.createElement(VisionPreviews, props),
      ));
    }

    exports.apply = apply;
    return module.exports;
  },
});

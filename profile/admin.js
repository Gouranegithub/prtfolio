// Admin view: edit, add, move, and remove content directly on the page.
//
// The password only unlocks editing in this browser. It is a client-side gate,
// not real security: edits stay a local draft until content.js is published to
// the repository, and publishing needs a GitHub token (or a manual commit).
//
// Relies on globals from script.js: uiText, skillMap, savedContent,
// draftStorageKey, contentPath, currentLanguage, activeSkillKey, applyLanguage.
(() => {
  const PASSWORD_HASH = "491b820cadc6d57c586615eaf8044b5f95b1814e7c0f78db83a29fc81dc8558f";
  const REPO = { owner: "Gouranegithub", name: "prtfolio", branch: "main" };
  const unlockedKey = "portfolio-admin-unlocked";
  const tokenKey = "portfolio-admin-github-token";
  const BLOCK_SELECTOR = [
    "li",
    "article",
    ".node",
    ".chip",
    ".cert-link",
    ".language-row",
    ".education-entry",
    ".proof-chip",
    ".strength-card",
    ".signal",
    ".role-tags span",
    ".contact-ribbon a",
    ".contact-actions a",
    ".cta-row a",
    ".topbar-links a",
    "section.section",
  ].join(", ");

  const shell = document.querySelector(".page-shell");
  if (!shell) {
    return;
  }

  const overrides = {
    i18n: { en: { ...savedContent?.i18n?.en }, fr: { ...savedContent?.i18n?.fr } },
    skills: { en: { ...savedContent?.skills?.en }, fr: { ...savedContent?.skills?.fr } },
  };

  let adminOn = false;
  let saveTimer = null;
  let currentBlock = null;
  let bar = null;
  let tools = null;
  let statusNode = null;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text) {
      node.textContent = text;
    }
    return node;
  };

  const setStatus = (message) => {
    if (statusNode) {
      statusNode.textContent = message;
    }
  };

  const sha256 = async (value) => {
    const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  };

  // ---------- saving ----------

  const snapshot = () => {
    const clone = shell.cloneNode(true);
    clone.querySelectorAll("[contenteditable]").forEach((node) => {
      node.removeAttribute("contenteditable");
      node.removeAttribute("spellcheck");
    });
    clone.querySelectorAll(".is-hidden").forEach((node) => node.classList.remove("is-hidden"));
    clone.querySelectorAll(".node.is-active").forEach((node) => node.classList.remove("is-active"));
    clone.querySelectorAll(".skill-list").forEach((node) => {
      node.innerHTML = "";
    });
    clone.querySelectorAll("[data-count]").forEach((node) => {
      node.textContent = "0";
    });
    return {
      savedAt: Date.now(),
      html: clone.innerHTML,
      i18n: overrides.i18n,
      skills: overrides.skills,
    };
  };

  const saveDraft = () => {
    window.clearTimeout(saveTimer);
    saveTimer = null;
    const data = snapshot();
    try {
      window.localStorage.setItem(draftStorageKey, JSON.stringify(data));
      setStatus("Draft saved in this browser — not published yet");
    } catch (error) {
      setStatus("Could not save the draft in this browser");
    }
    return data;
  };

  const scheduleSave = () => {
    setStatus("Editing…");
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveDraft, 500);
  };

  const contentFileText = (data) => `window.PORTFOLIO_CONTENT = ${JSON.stringify(data)};\n`;

  const downloadContent = () => {
    const blob = new Blob([contentFileText(saveDraft())], { type: "text/javascript" });
    const link = el("a");
    link.href = URL.createObjectURL(blob);
    link.download = "content.js";
    link.click();
    URL.revokeObjectURL(link.href);
    setStatus(`Downloaded — commit it as ${contentPath} to publish`);
  };

  const toBase64 = (text) => {
    let binary = "";
    new TextEncoder().encode(text).forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return btoa(binary);
  };

  const publishToGitHub = async () => {
    let token = window.localStorage.getItem(tokenKey);
    if (!token) {
      token = window.prompt(
        `GitHub token with "Contents: read and write" on ${REPO.owner}/${REPO.name}.\nIt is kept only in this browser.`
      );
    }
    if (!token) {
      return;
    }

    const api = `https://api.github.com/repos/${REPO.owner}/${REPO.name}/contents/${contentPath}`;
    const headers = { Authorization: `Bearer ${token.trim()}`, Accept: "application/vnd.github+json" };
    setStatus("Publishing…");

    try {
      const existing = await fetch(`${api}?ref=${REPO.branch}`, { headers });
      if (existing.status === 401 || existing.status === 403) {
        window.localStorage.removeItem(tokenKey);
        setStatus("GitHub rejected the token — nothing was published");
        return;
      }
      const sha = existing.ok ? (await existing.json()).sha : undefined;
      const response = await fetch(api, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message: "Update portfolio content from admin view",
          content: toBase64(contentFileText(saveDraft())),
          branch: REPO.branch,
          sha,
        }),
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          window.localStorage.removeItem(tokenKey);
        }
        setStatus(`Publish failed (GitHub answered ${response.status}) — nothing was published`);
        return;
      }
      window.localStorage.setItem(tokenKey, token.trim());
      setStatus("Published to GitHub — the live site updates after it redeploys");
    } catch (error) {
      setStatus("Publish failed (network error) — nothing was published");
    }
  };

  const resetDraft = () => {
    if (!window.confirm("Discard the draft saved in this browser and go back to the published version?")) {
      return;
    }
    window.clearTimeout(saveTimer);
    window.localStorage.removeItem(draftStorageKey);
    window.location.reload();
  };

  // ---------- text editing ----------

  const isSkillInspectorText = (node) =>
    node.classList.contains("skill-inspector-title") || node.classList.contains("skill-inspector-copy");

  const setTranslation = (key, value) => {
    uiText[currentLanguage][key] = value;
    overrides.i18n[currentLanguage][key] = value;
  };

  const recordText = (node) => {
    const value = node.textContent;

    if (isSkillInspectorText(node) && activeSkillKey) {
      const skill = skillMap[currentLanguage][activeSkillKey];
      skill[node.classList.contains("skill-inspector-title") ? "title" : "copy"] = value;
      overrides.skills[currentLanguage][activeSkillKey] = skill;
      return;
    }

    if (node.dataset.count !== undefined) {
      const count = parseInt(value, 10);
      if (!Number.isNaN(count)) {
        node.dataset.count = count;
      }
      return;
    }

    if (node.dataset.i18n) {
      setTranslation(node.dataset.i18n, value);
    }
  };

  const syncSharedText = (node) => {
    const key = node.dataset.i18n;
    if (!key || (isSkillInspectorText(node) && activeSkillKey)) {
      return;
    }
    document.querySelectorAll("[data-i18n]").forEach((other) => {
      if (other !== node && other.dataset.i18n === key && !isSkillInspectorText(other)) {
        other.textContent = uiText[currentLanguage][key];
      }
    });
  };

  const markEditable = () => {
    shell.querySelectorAll("*").forEach((node) => {
      if (node.tagName === "BUTTON" || node.closest("svg, .lang-toggle, .theme-toggle, .skill-list")) {
        return;
      }
      if (node.children.length === 0 && (node.textContent.trim() || node.dataset.i18n)) {
        node.contentEditable = "true";
        node.spellcheck = false;
      }
    });
  };

  const unmarkEditable = () => {
    shell.querySelectorAll("[contenteditable]").forEach((node) => {
      node.removeAttribute("contenteditable");
      node.removeAttribute("spellcheck");
    });
  };

  // ---------- block tools (move, duplicate, link, tags, delete) ----------

  const rekey = (root) => {
    const suffix = Date.now().toString(36);
    let index = 0;
    [root, ...root.querySelectorAll("*")].forEach((node) => {
      if (node.id) {
        node.id = `${node.id}-${suffix}`;
      }
      if (node.dataset.i18n && !isSkillInspectorText(node)) {
        const newKey = `custom_${suffix}_${index++}`;
        ["en", "fr"].forEach((language) => {
          const value = uiText[language][node.dataset.i18n] ?? node.textContent;
          uiText[language][newKey] = value;
          overrides.i18n[language][newKey] = value;
        });
        node.dataset.i18n = newKey;
      }
      if (node.dataset.skill) {
        const newSkill = `skill_${suffix}_${index++}`;
        ["en", "fr"].forEach((language) => {
          const source = skillMap[language][node.dataset.skill];
          const copy = source
            ? JSON.parse(JSON.stringify(source))
            : { title: node.textContent, copy: "", experience: [], projects: [] };
          skillMap[language][newSkill] = copy;
          overrides.skills[language][newSkill] = copy;
        });
        node.dataset.skill = newSkill;
        const y = parseFloat(node.style.getPropertyValue("--y")) || 50;
        node.style.setProperty("--y", `${Math.min(92, y + 9)}%`);
      }
    });
  };

  const linkOf = (block) => (block.matches("a") ? block : block.querySelector("a"));
  const tagAttribute = (block) =>
    block.dataset.tags !== undefined ? "tags" : block.dataset.filter !== undefined ? "filter" : null;

  const positionTools = () => {
    if (!tools || !currentBlock || !currentBlock.isConnected) {
      if (tools) {
        tools.hidden = true;
      }
      return;
    }
    tools.querySelector('[data-action="link"]').hidden = !linkOf(currentBlock);
    tools.querySelector('[data-action="tags"]').hidden = !tagAttribute(currentBlock);
    tools.hidden = false;
    const rect = currentBlock.getBoundingClientRect();
    const top = Math.max(window.scrollY, rect.top + window.scrollY - tools.offsetHeight);
    const left = Math.max(4, rect.right + window.scrollX - tools.offsetWidth);
    tools.style.top = `${top}px`;
    tools.style.left = `${left}px`;
  };

  const blockActions = {
    up: (block) => block.previousElementSibling?.before(block),
    down: (block) => block.nextElementSibling?.after(block),
    duplicate: (block) => {
      const clone = block.cloneNode(true);
      rekey(clone);
      block.after(clone);
      currentBlock = clone;
    },
    link: (block) => {
      const link = linkOf(block);
      const href = window.prompt("Link address (URL, mailto:, tel:, or #section):", link.getAttribute("href") || "");
      if (href !== null) {
        link.setAttribute("href", href.trim());
        if (link.dataset.resumeEn !== undefined) {
          link.dataset[currentLanguage === "fr" ? "resumeFr" : "resumeEn"] = href.trim();
        }
      }
    },
    tags: (block) => {
      const attribute = tagAttribute(block);
      const known = [...document.querySelectorAll(".chip[data-filter]")].map((chip) => chip.dataset.filter).join(", ");
      const message =
        attribute === "tags"
          ? `Filters this card appears under, separated by spaces.\nExisting filters: ${known}`
          : `Filter key for this button (cards list it in their filters).\nExisting filters: ${known}`;
      const value = window.prompt(message, block.dataset[attribute]);
      if (value !== null) {
        block.dataset[attribute] = value.trim();
      }
    },
    remove: (block) => {
      if (window.confirm("Delete this block?")) {
        block.remove();
        currentBlock = null;
      }
    },
  };

  const buildTools = () => {
    tools = el("div", "admin-tools");
    tools.hidden = true;
    [
      ["up", "↑", "Move up / left"],
      ["down", "↓", "Move down / right"],
      ["duplicate", "+ Copy", "Add a copy of this block right after it"],
      ["link", "Link", "Change where this links to"],
      ["tags", "Filters", "Change the experience filters"],
      ["remove", "Delete", "Delete this block"],
    ].forEach(([action, label, title]) => {
      const button = el("button", "", label);
      button.type = "button";
      button.dataset.action = action;
      button.title = title;
      tools.appendChild(button);
    });
    tools.addEventListener("click", (event) => {
      const action = event.target.closest("button")?.dataset.action;
      if (!action || !currentBlock) {
        return;
      }
      blockActions[action](currentBlock);
      markEditable();
      positionTools();
      scheduleSave();
    });
    document.body.appendChild(tools);
  };

  // ---------- admin bar ----------

  const buildBar = () => {
    bar = el("div", "admin-bar");
    const info = el("div", "admin-bar-info");
    info.appendChild(el("strong", "", "Admin view"));
    statusNode = el("span", "admin-status", "Click any text to edit it");
    info.appendChild(statusNode);
    info.appendChild(
      el(
        "small",
        "",
        "Double-click a button or skill to rename it · drag skills to move them · click the photo to replace it · hover a block to copy, move, relink, or delete it · switch language to edit the other translation"
      )
    );
    bar.appendChild(info);

    const actions = el("div", "admin-bar-actions");
    [
      ["Publish to GitHub", publishToGitHub],
      ["Download content.js", downloadContent],
      ["Discard draft", resetDraft],
      ["Exit", () => disable()],
    ].forEach(([label, handler]) => {
      const button = el("button", "", label);
      button.type = "button";
      button.addEventListener("click", handler);
      actions.appendChild(button);
    });
    bar.appendChild(actions);
    document.body.appendChild(bar);
  };

  // ---------- page-level handlers (active only in admin view) ----------

  let drag = null;

  shell.addEventListener("input", (event) => {
    if (!adminOn) {
      return;
    }
    const node = event.target.closest?.("[contenteditable]");
    if (node) {
      recordText(node);
      scheduleSave();
    }
  });

  shell.addEventListener("focusout", (event) => {
    if (adminOn && event.target.dataset?.i18n) {
      syncSharedText(event.target);
    }
  });

  shell.addEventListener("keydown", (event) => {
    if (adminOn && event.key === "Enter" && event.target.isContentEditable) {
      event.preventDefault();
      event.target.blur();
    }
  });

  shell.addEventListener("paste", (event) => {
    if (adminOn && event.target.isContentEditable) {
      event.preventDefault();
      document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
    }
  });

  shell.addEventListener(
    "click",
    (event) => {
      if (!adminOn || event.target.closest(".admin-link")) {
        return;
      }
      const image = event.target.closest("img");
      if (image) {
        event.preventDefault();
        const src = window.prompt("Image address (URL or path in the repository):", image.getAttribute("src") || "");
        if (src) {
          image.setAttribute("src", src.trim());
          scheduleSave();
        }
        return;
      }
      if (event.target.closest("a")) {
        event.preventDefault();
      }
    },
    true
  );

  shell.addEventListener("dblclick", (event) => {
    const button = event.target.closest("button");
    if (!adminOn || !button || button.closest(".lang-toggle, .theme-toggle, .admin-link")) {
      return;
    }
    const value = window.prompt("Label:", button.textContent.trim());
    if (value === null) {
      return;
    }
    button.textContent = value;
    if (button.dataset.i18n) {
      setTranslation(button.dataset.i18n, value);
      syncSharedText(button);
    } else if (button.dataset.skill) {
      const skill = skillMap[currentLanguage][button.dataset.skill];
      if (skill) {
        skill.title = value;
        overrides.skills[currentLanguage][button.dataset.skill] = skill;
      }
    }
    scheduleSave();
  });

  shell.addEventListener("mouseover", (event) => {
    if (!adminOn || drag) {
      return;
    }
    const block = event.target.closest(BLOCK_SELECTOR);
    if (block && block !== currentBlock) {
      currentBlock = block;
      positionTools();
    }
  });

  shell.addEventListener("pointerdown", (event) => {
    const node = event.target.closest(".constellation .node");
    if (adminOn && node) {
      drag = { node, startX: event.clientX, startY: event.clientY, moved: false };
    }
  });

  document.addEventListener("pointermove", (event) => {
    if (!drag) {
      return;
    }
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) {
      return;
    }
    drag.moved = true;
    const rect = drag.node.parentElement.getBoundingClientRect();
    const clamp = (value) => Math.min(96, Math.max(4, value));
    drag.node.style.setProperty("--x", `${clamp(((event.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
    drag.node.style.setProperty("--y", `${clamp(((event.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
    positionTools();
  });

  document.addEventListener("pointerup", () => {
    if (drag?.moved) {
      scheduleSave();
    }
    drag = null;
  });

  window.addEventListener("resize", positionTools);

  // ---------- entering and leaving ----------

  const enable = () => {
    adminOn = true;
    window.sessionStorage.setItem(unlockedKey, "1");
    document.body.classList.add("admin-mode");
    if (!bar) {
      buildBar();
      buildTools();
    }
    bar.hidden = false;
    markEditable();
  };

  const disable = () => {
    if (saveTimer) {
      saveDraft();
    }
    adminOn = false;
    currentBlock = null;
    window.sessionStorage.removeItem(unlockedKey);
    document.body.classList.remove("admin-mode");
    unmarkEditable();
    bar.hidden = true;
    tools.hidden = true;
  };

  const askPassword = () => {
    if (!window.crypto?.subtle) {
      window.alert("The admin view needs a secure page (https or localhost).");
      return;
    }

    const dialog = el("dialog", "admin-dialog");
    const form = el("form");
    form.method = "dialog";
    const label = el("label", "", "Admin password");
    const input = el("input");
    input.type = "password";
    input.autocomplete = "current-password";
    input.required = true;
    label.appendChild(input);
    const error = el("p", "admin-dialog-error");
    const row = el("div", "admin-dialog-actions");
    const cancel = el("button", "", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => dialog.close());
    const submit = el("button", "admin-dialog-submit", "Open admin view");
    submit.type = "submit";
    row.append(cancel, submit);
    form.append(label, error, row);
    dialog.appendChild(form);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if ((await sha256(input.value)) === PASSWORD_HASH) {
        dialog.close();
        enable();
      } else {
        error.textContent = "Wrong password.";
        input.select();
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();
  };

  document.addEventListener("click", (event) => {
    if (!event.target.closest?.(".admin-link")) {
      return;
    }
    if (adminOn) {
      disable();
    } else {
      askPassword();
    }
  });

  if (window.sessionStorage.getItem(unlockedKey) === "1") {
    enable();
  }
})();

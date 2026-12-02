/* Based on https://github.com/InsanityStudio/screleted */
export default async function ({ addon, console, msg }) {
  const SCRATCH_API_BASE = "https://api.scratch.mit.edu";
  const DEFAULT_AVATAR = "https://cdn2.scratch.mit.edu/get_image/user/default_60x60.png";
  const DEFAULT_PROJECT = "https://cdn2.scratch.mit.edu/get_image/project/1147906174_144x108.png";
  const PREVIEW_LIMITS = {
    projects: 5,
    favorites: 5,
    studios: 4,
    studios_following: 4,
    following: 9,
    followers: 9,
  };
  const PAGE_SIZE = 60;
  const COUNTED = ["projects", "favorites", "studios", "following", "followers"];

  const match = location.pathname.match(/^\/users\/([^/]+)(?:\/([^/]+))?\/?$/);
  if (!match) return;
  const requestedUsername = decodeURIComponent(match[1]);
  const initialSection = match[2] || null;

  const el = await addon.tab.waitForElement("#page-404, #profile-data");
  if (el.id === "profile-data" || document.querySelector("#profile-data")) return;

  const content = document.querySelector("#content") || el.parentElement;
  const orig404 = content.querySelector("#page-404") || el;

  const SECTIONS = {
    projects: {
      fullTitle: msg("shared-projects"),
      title: msg("shared-projects"),
      path: "projects",
      kind: "project",
      empty: (n) => `${n} hasn't shared any projects`,
    },
    favorites: {
      fullTitle: msg("favorites"),
      title: msg("favorite-projects"),
      path: "favorites",
      kind: "project",
      empty: (n) => `${n} hasn't favorited any projects`,
    },
    studios_following: {
      fullTitle: msg("studios-following-full"),
      title: msg("studios-following"),
      path: null,
      kind: "studio",
      empty: (n) => `${n} isn't following any studios yet`,
    },
    studios: {
      fullTitle: msg("studios-curate"),
      title: msg("studios-curate"),
      path: "studios/curate",
      kind: "studio",
      empty: (n) => `${n} isn't curating any studios yet`,
    },
    following: {
      fullTitle: msg("following"),
      title: msg("following"),
      path: "following",
      kind: "user",
      empty: (n) => `${n} isn't following anyone yet`,
    },
    followers: {
      fullTitle: msg("followers"),
      title: msg("followers"),
      path: "followers",
      kind: "user",
      empty: (n) => `${n} doesn't have any followers yet`,
    },
  };

  const apiCache = new Map();
  function fetchScratchAPI(endpoint) {
    const key = endpoint.toLowerCase();
    const hit = apiCache.get(key);
    if (hit && Date.now() - hit.t < 300000) return hit.p;
    const p = (async () => {
      for (let tries = 0; ; tries++) {
        let res = null;
        try {
          res = await fetch(SCRATCH_API_BASE + endpoint);
        } catch (e) {
          if (tries >= 2) throw e;
        }
        if (res) {
          if (res.status === 404) {
            const err = new Error("HTTP 404");
            err.notFound = true;
            throw err;
          }
          if (res.ok) return { data: await res.json() };
          if (res.status !== 429 && res.status < 500) throw new Error(`HTTP ${res.status}`);
          if (tries >= 2) throw new Error(`HTTP ${res.status}`);
        }
        await new Promise((r) => setTimeout(r, 400 * 2 ** tries));
      }
    })();
    apiCache.set(key, { t: Date.now(), p });
    p.catch(() => {
      if (apiCache.get(key)?.p === p) apiCache.delete(key);
    });
    return p;
  }

  let user;
  try {
    const res = await fetchScratchAPI("/users/" + encodeURIComponent(requestedUsername));
    user = res.data;
  } catch (e) {
    return; // Not in API either; keep Scratch's 404 page
  }
  if (!user || typeof user !== "object" || !user.username) return;

  const originalTitle = document.title;
  const profileUrl = (name) => `https://scratch.mit.edu/users/${encodeURIComponent(name)}/`;

  function formatJoinDate(joinedIso) {
    if (!joinedIso) return msg("unknown");
    const joined = new Date(joinedIso);
    const now = new Date();
    let years = now.getFullYear() - joined.getFullYear();
    let months = now.getMonth() - joined.getMonth();
    if (months < 0) {
      years--;
      months += 12;
    }
    const parts = [];
    if (years > 0) parts.push(`${years}\u00a0year${years > 1 ? "s" : ""}`);
    if (months > 0) parts.push(`${months}\u00a0month${months > 1 ? "s" : ""}`);
    return parts.length ? `${parts.join(", ")} ago` : "just now";
  }

  function formatTimestamp(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return msg("unknown");
    return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, "") + " UTC";
  }

  function renderMentions(element, value) {
    const text = String(value ?? "");
    const pattern = /(^|[^A-Za-z0-9_@])@([A-Za-z0-9_-]{3,20})(?![A-Za-z0-9_-])/g;
    let lastIndex = 0;
    let m;
    element.textContent = "";
    while ((m = pattern.exec(text)) !== null) {
      const start = m.index + m[1].length;
      if (start > lastIndex) element.appendChild(document.createTextNode(text.slice(lastIndex, start)));
      const uname = m[2];
      const link = document.createElement("a");
      link.href = profileUrl(uname);
      link.textContent = "@" + uname;
      element.appendChild(link);
      lastIndex = pattern.lastIndex;
    }
    if (lastIndex < text.length) element.appendChild(document.createTextNode(text.slice(lastIndex)));
  }

  // Parse studios_following HTML from scratch.mit.edu directly (same-origin)
  function parseFollowing(html, page) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const byId = new Map();
    for (const a of doc.querySelectorAll('a[href*="/studios/"]')) {
      const m = a.getAttribute("href")?.match(/\/studios\/(\d+)\/?/);
      if (!m) continue;
      const id = Number(m[1]);
      const title = a.textContent.replace(/\s+/g, " ").trim();
      if (!byId.has(id)) byId.set(id, { id, title });
      else if (!byId.get(id).title && title) byId.get(id).title = title;
    }
    const studios = [...byId.values()].map((s) => ({
      id: s.id,
      title: s.title || `Studio ${s.id}`,
      image: `https://cdn2.scratch.mit.edu/get_image/gallery/${s.id}_170x100.png`,
    }));
    const head = /Studios I Follow\s*\(\s*([\d,]+)\s*\)/i.exec(doc.body?.textContent || "");
    const total = head ? parseInt(head[1].replace(/,/g, ""), 10) : null;
    let pages = page;
    for (const a of doc.querySelectorAll('a[href*="page="]')) {
      const pm = a.getAttribute("href")?.match(/[?&]page=(\d+)/);
      if (pm) pages = Math.max(pages, parseInt(pm[1], 10));
    }
    return { total, page, pages, hasNext: pages > page, studios };
  }

  const followedCache = new Map();
  function fetchFollowedStudios(username, page) {
    const key = `${username.toLowerCase()}|${page}`;
    const hit = followedCache.get(key);
    if (hit && Date.now() - hit.t < 300000) return hit.p;
    const p = (async () => {
      const r = await fetch(`/users/${encodeURIComponent(username)}/studios_following/?page=${page}`);
      if (r.status === 404) {
        const err = new Error("HTTP 404");
        err.notFound = true;
        throw err;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return parseFollowing(await r.text(), page);
    })();
    followedCache.set(key, { t: Date.now(), p });
    p.catch(() => {
      if (followedCache.get(key)?.p === p) followedCache.delete(key);
    });
    return p;
  }

  async function fetchFeatured(username) {
    try {
      const r = await fetch(`/site-api/users/all/${encodeURIComponent(username)}/`, {
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      if (!r.ok) return null;
      const j = await r.json();
      const fd = j && j.featured_project_data;
      if (!fd || !fd.id) return null;
      return { label: j.featured_project_label_name || "", data: fd };
    } catch (e) {
      return null;
    }
  }

  // Build root container
  const root = document.createElement("div");
  root.className = "sa-deleted-profile";
  root.id = "sa-deleted-profile-root";

  const profileView = document.createElement("div");
  profileView.id = "profile-view";

  const fullView = document.createElement("div");
  fullView.id = "sa-sdp-full-view";
  fullView.style.display = "none";

  root.append(profileView, fullView);

  // Build #profile-data
  const profile = user.profile || {};
  const avatarSrc = (profile.images && (profile.images["60x60"] || profile.images["90x90"])) || DEFAULT_AVATAR;
  const avatarHref =
    user.id != null ? `https://uploads.scratch.mit.edu/get_image/user/${user.id}_500x500.png` : profileUrl(user.username);
  const joinedIso = user.history && user.history.joined;

  const profileBox = document.createElement("div");
  profileBox.className = "box";
  profileBox.id = "profile-data";

  const boxHead = document.createElement("div");
  boxHead.className = "box-head";

  const avatarForm = document.createElement("form");
  avatarForm.id = "profile-avatar";
  avatarForm.className = "portrait";
  const avatarWrap = document.createElement("div");
  avatarWrap.className = "avatar";
  const avatarLink = document.createElement("a");
  avatarLink.href = avatarHref;
  avatarLink.target = "_blank";
  avatarLink.rel = "noopener";
  const avatarImg = document.createElement("img");
  avatarImg.src = avatarSrc;
  avatarImg.width = 55;
  avatarImg.height = 55;
  avatarLink.appendChild(avatarImg);
  avatarWrap.appendChild(avatarLink);
  avatarForm.appendChild(avatarWrap);

  const headerText = document.createElement("div");
  headerText.className = "header-text";
  const h2 = document.createElement("h2");
  h2.textContent = user.username;
  const detailsP = document.createElement("p");
  detailsP.className = "profile-details";
  const groupSpan = document.createElement("span");
  groupSpan.className = "group";
  groupSpan.textContent = msg("scr-group");
  const joinedSpan = document.createElement("span");
  joinedSpan.title = joinedIso ? joinedIso.split("T")[0] : "";
  joinedSpan.textContent = formatJoinDate(joinedIso);
  const countrySpan = document.createElement("span");
  countrySpan.className = "location";
  countrySpan.textContent = profile.country || "";
  detailsP.append(groupSpan, `${msg("joined")} `, joinedSpan, countrySpan);
  headerText.append(h2, detailsP);
  boxHead.append(avatarForm, headerText);

  const boxContent = document.createElement("div");
  boxContent.className = "box-content";
  boxContent.id = "profile-box";
  const actionBar = document.createElement("div");
  actionBar.className = "action-bar";
  const inner = document.createElement("div");
  inner.className = "inner clearfix";

  const userContent = document.createElement("div");
  userContent.className = "user-content";
  const userDetails = document.createElement("div");
  userDetails.id = "user-details";
  userDetails.className = "about";

  const bioH3 = document.createElement("h3");
  bioH3.textContent = msg("about-me");
  const bioReadonly = document.createElement("div");
  bioReadonly.id = "bio-readonly";
  bioReadonly.className = "read-only";
  const bioViewport = document.createElement("div");
  bioViewport.className = "viewport";
  const bioP = document.createElement("p");
  bioP.className = "overview";
  bioP.id = "profile-bio";
  renderMentions(bioP, profile.bio || "");
  bioViewport.appendChild(bioP);
  bioReadonly.appendChild(bioViewport);

  const statusH3 = document.createElement("h3");
  statusH3.textContent = msg("wiwo");
  const statusReadonly = document.createElement("div");
  statusReadonly.id = "status-readonly";
  statusReadonly.className = "read-only";
  const statusViewport = document.createElement("div");
  statusViewport.className = "viewport";
  const statusP = document.createElement("p");
  statusP.className = "overview";
  statusP.id = "profile-status";
  renderMentions(statusP, profile.status || "");
  statusViewport.appendChild(statusP);
  statusReadonly.appendChild(statusViewport);

  userDetails.append(bioH3, bioReadonly, statusH3, statusReadonly);

  const playerDiv = document.createElement("div");
  playerDiv.className = "player";
  playerDiv.style.display = "none";
  const featHeading = document.createElement("h3");
  featHeading.className = "featured-project-heading";
  featHeading.textContent = msg("featured-project");
  const stageDiv = document.createElement("div");
  stageDiv.className = "stage";
  stageDiv.style.width = "282px";
  const featImgLink = document.createElement("a");
  const featImg = document.createElement("img");
  featImg.width = 282;
  featImg.height = 210;
  featImg.alt = msg("featured-project");
  featImg.style.background = "#f2f2f2";
  featImgLink.appendChild(featImg);
  stageDiv.appendChild(featImgLink);
  const featTitleSpan = document.createElement("span");
  featTitleSpan.className = "title";
  const featTitleLink = document.createElement("a");
  featTitleLink.className = "project-name";
  featTitleSpan.appendChild(featTitleLink);
  playerDiv.append(featHeading, stageDiv, featTitleSpan);

  userContent.append(userDetails, playerDiv);

  const doingDiv = document.createElement("div");
  doingDiv.className = "doing";
  const doingH3 = document.createElement("h3");
  doingH3.textContent = msg("what-ive-been-doing");
  const feedDiv = document.createElement("div");
  feedDiv.id = "activity-feed";
  const acctDiv = document.createElement("div");
  acctDiv.className = "acct";

  const acctRow = document.createElement("div");
  acctRow.append(`${msg("account")} `);
  const delSpan = document.createElement("span");
  delSpan.className = "del";
  delSpan.textContent = msg("deleted");
  acctRow.appendChild(delSpan);

  const joinedRow = document.createElement("div");
  joinedRow.append(`${msg("joined")}: `);
  const joinedStrong = document.createElement("strong");
  joinedStrong.textContent = joinedIso ? formatTimestamp(joinedIso) : msg("unknown");
  joinedRow.appendChild(joinedStrong);

  const msgRow = document.createElement("div");
  msgRow.append(`${msg("messages")} `);
  const msgStrong = document.createElement("strong");
  msgStrong.textContent = msg("loading");
  msgRow.appendChild(msgStrong);

  acctDiv.append(acctRow, joinedRow, msgRow);
  feedDiv.appendChild(acctDiv);
  doingDiv.append(doingH3, feedDiv);

  inner.append(userContent, doingDiv);
  boxContent.append(actionBar, inner);
  profileBox.append(boxHead, boxContent);

  const sectionsDiv = document.createElement("div");
  sectionsDiv.id = "sections";
  profileView.append(profileBox, sectionsDiv);

  // Full view ("View all")
  const fullBox = document.createElement("div");
  fullBox.className = "box";
  const fullHead = document.createElement("div");
  fullHead.className = "box-head";
  const fullPortrait = document.createElement("div");
  fullPortrait.className = "portrait";
  const fullAvatarLink = document.createElement("a");
  fullAvatarLink.href = profileUrl(user.username);
  const fullAvatarImg = document.createElement("img");
  fullAvatarImg.src =
    user.id != null ? `https://uploads.scratch.mit.edu/get_image/user/${user.id}_114x114.png` : avatarSrc;
  fullAvatarImg.onerror = () => {
    fullAvatarImg.onerror = null;
    fullAvatarImg.src = avatarSrc;
  };
  fullAvatarLink.appendChild(fullAvatarImg);
  fullPortrait.appendChild(fullAvatarLink);
  const fullH2 = document.createElement("h2");
  const fullUserLink = document.createElement("a");
  fullUserLink.href = profileUrl(user.username);
  fullUserLink.textContent = user.username;
  const fullSectionSpan = document.createElement("span");
  fullH2.append(fullUserLink, " \u00bb ", fullSectionSpan);
  fullHead.append(fullPortrait, fullH2);
  const fullContent = document.createElement("div");
  fullContent.className = "box-content";
  const fullGridWrap = document.createElement("div");
  fullGridWrap.className = "media-grid";
  const fullGrid = document.createElement("ul");
  fullGridWrap.appendChild(fullGrid);
  const pagingDiv = document.createElement("div");
  pagingDiv.className = "pagination";
  fullContent.append(fullGridWrap, pagingDiv);
  fullBox.append(fullHead, fullContent);
  fullView.appendChild(fullBox);

  // Helpers for cards & counts
  const countCache = new Map();
  const sectionEndpoint = (key, limit, offset) =>
    `/users/${encodeURIComponent(user.username)}/${SECTIONS[key].path}?limit=${limit}&offset=${offset}`;

  const makerQueue = [];
  let makerActive = 0;
  function pumpMakerQueue() {
    while (makerActive < 6 && makerQueue.length) {
      const { link, item } = makerQueue.shift();
      makerActive++;
      fetchScratchAPI("/projects/" + encodeURIComponent(item.id))
        .then(({ data }) => {
          const n = data?.author?.username;
          if (!n) return;
          link.textContent = n;
          link.href = profileUrl(n);
        })
        .catch(() => {})
        .finally(() => {
          makerActive--;
          pumpMakerQueue();
        });
    }
  }
  function fillMaker(link, item) {
    if (!link) return;
    makerQueue.push({ link, item });
    pumpMakerQueue();
  }

  function createCard(kind, item, showAuthor) {
    const li = document.createElement("li");
    if (kind === "user") {
      const imgs = item.profile?.images || {};
      const src = imgs["90x90"] || imgs["60x60"] || DEFAULT_AVATAR;
      li.className = "sa-sdp-card user";
      const a = document.createElement("a");
      a.href = profileUrl(item.username);
      const img = document.createElement("img");
      img.src = src;
      img.loading = "lazy";
      const span = document.createElement("span");
      span.className = "name";
      span.textContent = item.username;
      a.append(img, span);
      li.appendChild(a);
    } else if (kind === "studio") {
      const url = `https://scratch.mit.edu/studios/${encodeURIComponent(item.id)}/`;
      li.className = "sa-sdp-card studio";
      const thumb = document.createElement("a");
      thumb.className = "thumb";
      thumb.href = url;
      const img = document.createElement("img");
      img.src = item.image || DEFAULT_PROJECT;
      img.loading = "lazy";
      thumb.appendChild(img);
      const nameA = document.createElement("a");
      nameA.className = "name";
      nameA.href = url;
      nameA.title = item.title;
      nameA.textContent = item.title;
      li.append(thumb, nameA);
    } else {
      const url = `https://scratch.mit.edu/projects/${item.id}/`;
      const name = showAuthor === "owner" ? item.author?.username || user.username : item.author?.username || "";
      li.className = "sa-sdp-card project";
      const imgA = document.createElement("a");
      imgA.href = url;
      const img = document.createElement("img");
      img.src = item.image || DEFAULT_PROJECT;
      img.loading = "lazy";
      imgA.appendChild(img);
      const nameA = document.createElement("a");
      nameA.className = "name";
      nameA.href = url;
      nameA.title = item.title;
      nameA.textContent = item.title;
      li.append(imgA, nameA);
      if (name || showAuthor === "author") {
        const by = document.createElement("span");
        by.className = "by";
        const pname = document.createElement("a");
        pname.href = name ? profileUrl(name) : "#";
        pname.textContent = name || "…";
        by.appendChild(pname);
        li.appendChild(by);
        if (showAuthor === "author" && !name) fillMaker(pname, item);
      }
    }
    return li;
  }

  function fillGrid(ul, kind, items, emptyMsg, showAuthor) {
    ul.textContent = "";
    if (!items.length) {
      const li = document.createElement("li");
      li.className = "empty-field";
      const h4 = document.createElement("h4");
      h4.textContent = emptyMsg;
      li.appendChild(h4);
      ul.appendChild(li);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const it of items) frag.appendChild(createCard(kind, it, showAuthor));
    ul.appendChild(frag);
  }

  function createFullItem(kind, item, showAuthor) {
    const li = document.createElement("li");
    if (kind === "user") {
      const imgs = item.profile?.images || {};
      const src = imgs["60x60"] || imgs["90x90"] || DEFAULT_AVATAR;
      li.className = "user thumb item";
      const a = document.createElement("a");
      a.href = profileUrl(item.username);
      a.title = item.username;
      const img = document.createElement("img");
      img.className = "lazy";
      img.width = 60;
      img.height = 60;
      img.loading = "lazy";
      img.src = src;
      a.appendChild(img);
      const titleSpan = document.createElement("span");
      titleSpan.className = "title";
      const titleA = document.createElement("a");
      titleA.href = profileUrl(item.username);
      titleA.title = item.username;
      titleA.textContent = item.username;
      titleSpan.appendChild(titleA);
      li.append(a, titleSpan);
    } else if (kind === "studio") {
      const url = `https://scratch.mit.edu/studios/${encodeURIComponent(item.id)}/`;
      const src = `https://cdn2.scratch.mit.edu/get_image/gallery/${item.id}_170x100.png`;
      li.className = "gallery thumb item";
      const a = document.createElement("a");
      a.href = url;
      a.className = "image";
      const imgSpan = document.createElement("span");
      imgSpan.className = "image";
      const img = document.createElement("img");
      img.className = "lazy";
      img.width = 170;
      img.height = 100;
      img.loading = "lazy";
      img.style.display = "block";
      img.src = src;
      img.onerror = () => {
        img.onerror = null;
        img.src = item.image || DEFAULT_PROJECT;
      };
      imgSpan.appendChild(img);
      const stats = document.createElement("span");
      stats.className = "stats";
      const icon = document.createElement("span");
      icon.className = "icon-sm studio white";
      stats.appendChild(icon);
      a.append(imgSpan, stats);
      const titleSpan = document.createElement("span");
      titleSpan.className = "title";
      const titleA = document.createElement("a");
      titleA.href = url;
      titleA.textContent = item.title;
      titleSpan.appendChild(titleA);
      li.append(a, titleSpan);
    } else {
      const url = `https://scratch.mit.edu/projects/${item.id}/`;
      const src = `https://cdn2.scratch.mit.edu/get_image/project/${item.id}_144x108.png`;
      const name = showAuthor === "owner" ? item.author?.username || user.username : item.author?.username || "";
      li.className = "project thumb item";
      const a = document.createElement("a");
      a.href = url;
      const img = document.createElement("img");
      img.className = "lazy image";
      img.width = 144;
      img.height = 108;
      img.loading = "lazy";
      img.src = src;
      img.onerror = () => {
        img.onerror = null;
        img.src = item.image || DEFAULT_PROJECT;
      };
      a.appendChild(img);
      const titleSpan = document.createElement("span");
      titleSpan.className = "title";
      const titleA = document.createElement("a");
      titleA.href = url;
      titleA.textContent = item.title;
      titleSpan.appendChild(titleA);
      const ownerSpan = document.createElement("span");
      ownerSpan.className = "owner";
      if (name || showAuthor === "author") {
        ownerSpan.append("by ");
        const pname = document.createElement("a");
        pname.href = name ? profileUrl(name) : "#";
        pname.textContent = name || "…";
        ownerSpan.appendChild(pname);
        if (showAuthor === "author" && !name) fillMaker(pname, item);
      }
      li.append(a, titleSpan, ownerSpan);
    }
    return li;
  }

  function fillFull(ul, kind, items, emptyMsg, showAuthor) {
    ul.textContent = "";
    if (!items.length) {
      const li = document.createElement("li");
      li.className = "msg";
      li.textContent = emptyMsg;
      ul.appendChild(li);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const it of items) {
      frag.appendChild(document.createTextNode("\n       "));
      const spacer = document.createElement("li");
      spacer.appendChild(document.createTextNode("\n"));
      frag.appendChild(spacer);
      frag.appendChild(createFullItem(kind, it, showAuthor));
      frag.appendChild(document.createTextNode("\n"));
    }
    ul.appendChild(frag);
  }

  function setFeatured(project, label) {
    playerDiv.style.display = project ? "" : "none";
    if (!project) return;
    featHeading.textContent = label || msg("featured-project");
    featImg.onerror = project.fallback
      ? function () {
          this.onerror = null;
          this.src = project.fallback;
        }
      : null;
    featImg.src = project.image;
    featTitleLink.textContent = project.title;
    featTitleLink.href = featImgLink.href = `https://scratch.mit.edu/projects/${project.id}/`;
  }

  async function countItems(key) {
    const has = async (off) => {
      const { data } = await fetchScratchAPI(sectionEndpoint(key, 1, off));
      return Array.isArray(data) && data.length > 0;
    };
    if (!(await has(0))) return 0;
    let lo = 0;
    let hi = 1;
    while (hi < 1000000 && (await has(hi))) {
      lo = hi;
      hi *= 4;
    }
    while (hi - lo > 1) {
      const step = (hi - lo) / 4;
      const pts = [];
      for (let i = 1; i < 4; i++) {
        const p = Math.floor(lo + step * i);
        if (p > lo && p < hi && !pts.includes(p)) pts.push(p);
      }
      const res = await Promise.all(pts.map(has));
      let nlo = lo;
      let nhi = hi;
      for (let i = 0; i < pts.length; i++) {
        if (res[i]) nlo = pts[i];
        else {
          nhi = pts[i];
          break;
        }
      }
      lo = nlo;
      hi = nhi;
    }
    return lo + 1;
  }

  // Build section boxes
  for (const key of Object.keys(SECTIONS)) {
    const box = document.createElement("div");
    box.className = "box slider-carousel-container prevent-select";
    box.style.marginTop = "20px";
    box.id = "section-" + key;
    if (key === "studios" || key === "studios_following") box.style.display = "none";

    const head = document.createElement("div");
    head.className = "box-head";
    const h4 = document.createElement("h4");
    h4.textContent = SECTIONS[key].title;
    const countSpan = document.createElement("span");
    countSpan.className = "count";
    h4.appendChild(countSpan);
    const viewAll = document.createElement("a");
    viewAll.href = `${profileUrl(user.username)}${key}/`;
    viewAll.dataset.viewAll = key;
    viewAll.style.display = "none";
    viewAll.textContent = msg("view-all");
    head.append(h4, viewAll);

    const body = document.createElement("div");
    body.className = "box-content";
    body.style.minHeight = "60px";
    const ul = document.createElement("ul");
    ul.className = `sa-sdp-grid preview k-${SECTIONS[key].kind}`;
    const loadingLi = document.createElement("li");
    loadingLi.className = "msg";
    loadingLi.textContent = msg("loading");
    ul.appendChild(loadingLi);
    body.appendChild(ul);
    box.append(head, body);
    sectionsDiv.appendChild(box);
  }

  let currentFull = { key: null, page: 1 };

  async function showFull(key, page) {
    currentFull = { key, page };
    const sec = SECTIONS[key];
    profileView.style.display = "none";
    fullView.style.display = "";
    const c = countCache.get(key);
    fullSectionSpan.textContent = sec.fullTitle + (c != null ? ` (${c})` : "");
    fullGrid.textContent = "";
    const loadingLi = document.createElement("li");
    loadingLi.className = "msg";
    loadingLi.textContent = msg("loading");
    fullGrid.appendChild(loadingLi);
    pagingDiv.textContent = "";
    window.scrollTo(0, 0);

    try {
      let items;
      let totalPages = null;
      let hasNext = false;
      if (key === "studios_following") {
        const res = await fetchFollowedStudios(user.username, page);
        items = res.studios;
        totalPages = res.pages;
        hasNext = res.hasNext;
        if (res.total != null) fullSectionSpan.textContent = `${sec.fullTitle} (${res.total})`;
      } else {
        const start = (page - 1) * PAGE_SIZE;
        const reqs = [];
        for (let off = start; off < start + PAGE_SIZE; off += 40) {
          reqs.push(fetchScratchAPI(sectionEndpoint(key, Math.min(40, start + PAGE_SIZE - off), off)));
        }
        const results = await Promise.all(reqs);
        items = results.reduce((all, r) => all.concat(Array.isArray(r.data) ? r.data : []), []);
        hasNext = items.length >= PAGE_SIZE;
        if (c != null) totalPages = Math.max(1, Math.ceil(c / PAGE_SIZE));
      }
      if (currentFull.key !== key || currentFull.page !== page) return;

      fillFull(
        fullGrid,
        sec.kind,
        items,
        page > 1 ? "No more results." : sec.empty(user.username),
        key === "favorites" ? "author" : key === "projects" ? "owner" : false
      );

      if (COUNTED.includes(key) && countCache.get(key) == null) {
        if (page === 1 && items.length < PAGE_SIZE) {
          countCache.set(key, items.length);
          fullSectionSpan.textContent = `${sec.fullTitle} (${items.length})`;
        } else {
          countItems(key)
            .then((n) => {
              countCache.set(key, n);
              if (currentFull.key === key) fullSectionSpan.textContent = `${sec.fullTitle} (${n})`;
            })
            .catch(() => {});
        }
      }

      if (page > 1 || hasNext) {
        const prev = document.createElement(page > 1 ? "a" : "span");
        prev.textContent = "« previous";
        if (page > 1) {
          prev.href = "#";
          prev.onclick = (e) => {
            e.preventDefault();
            showFull(key, page - 1);
          };
        } else prev.className = "disabled";

        const next = document.createElement(hasNext ? "a" : "span");
        next.textContent = "next »";
        if (hasNext) {
          next.href = "#";
          next.onclick = (e) => {
            e.preventDefault();
            showFull(key, page + 1);
          };
        } else next.className = "disabled";

        const pageText = document.createElement("span");
        pageText.className = "page-current active";
        pageText.textContent = totalPages ? ` ${page} / ${totalPages} ` : ` ${page} `;
        pagingDiv.append(prev, pageText, next);
      }
    } catch (err) {
      fullGrid.textContent = "";
      const li = document.createElement("li");
      li.className = "msg";
      li.textContent = err.notFound ? "Not available for this account." : `Could not load: ${err.message}`;
      fullGrid.appendChild(li);
    }
  }

  const goBackToProfile = (e) => {
    e.preventDefault();
    fullView.style.display = "none";
    profileView.style.display = "";
    currentFull = { key: null, page: 1 };
  };
  fullAvatarLink.onclick = goBackToProfile;
  fullUserLink.onclick = goBackToProfile;

  root.addEventListener("click", (e) => {
    const viewAll = e.target.closest("[data-view-all]");
    if (viewAll) {
      e.preventDefault();
      showFull(viewAll.dataset.viewAll, 1);
    }
  });

  // Swap 404 page with deleted profile view
  function applyState(enabled) {
    if (enabled) {
      if (orig404) orig404.style.display = "none";
      if (!root.isConnected) content.appendChild(root);
      root.style.display = "";
      document.title = `${user.username} on Scratch`;
    } else {
      root.style.display = "none";
      if (orig404) orig404.style.display = "";
      document.title = originalTitle;
    }
  }

  applyState(true);
  addon.self.addEventListener("disabled", () => applyState(false));
  addon.self.addEventListener("reenabled", () => applyState(true));

  // Load messages count
  fetchScratchAPI(`/users/${encodeURIComponent(user.username)}/messages/count`)
    .then(({ data }) => {
      msgStrong.textContent = typeof data?.count === "number" ? String(data.count) : msg("unknown");
    })
    .catch(() => {
      msgStrong.textContent = msg("unknown");
    });

  // Load featured project + all sections in parallel
  const featuredPromise = fetchFeatured(user.username).then((res) => {
    if (!res) return false;
    const fd = res.data;
    const thumb = fd.thumbnail_url?.startsWith("//") ? "https:" + fd.thumbnail_url : fd.thumbnail_url || "";
    setFeatured(
      {
        id: fd.id,
        title: fd.title || "Untitled",
        image: `https://cdn2.scratch.mit.edu/get_image/project/${fd.id}_282x210.png`,
        fallback: thumb,
      },
      res.label || msg("featured-project")
    );
    return true;
  });

  const sectionPromises = Object.keys(SECTIONS).map(async (key) => {
    const box = document.getElementById("section-" + key);
    const ul = box.querySelector(".sa-sdp-grid");
    const viewAll = box.querySelector("[data-view-all]");
    const countSpan = box.querySelector(".count");

    if (key === "studios_following") {
      try {
        const res = await fetchFollowedStudios(user.username, 1);
        if (!res.studios.length) return null;
        fillGrid(ul, "studio", res.studios.slice(0, PREVIEW_LIMITS[key]), SECTIONS[key].empty(user.username), false);
        viewAll.style.display = "";
        if (res.total != null) countSpan.textContent = ` (${res.total})`;
        box.style.display = "";
        return res.studios;
      } catch (e) {
        return null;
      }
    }

    try {
      const { data } = await fetchScratchAPI(sectionEndpoint(key, PREVIEW_LIMITS[key], 0));
      const items = Array.isArray(data) ? data : [];
      fillGrid(
        ul,
        SECTIONS[key].kind,
        items.slice(0, PREVIEW_LIMITS[key]),
        SECTIONS[key].empty(user.username),
        key === "favorites" ? "author" : key === "projects" ? "owner" : false
      );
      viewAll.style.display = items.length ? "" : "none";
      if (key === "studios" && items.length) box.style.display = "";

      if (COUNTED.includes(key)) {
        if (items.length < PREVIEW_LIMITS[key]) {
          countCache.set(key, items.length);
          countSpan.textContent = ` (${items.length})`;
        } else {
          countItems(key)
            .then((n) => {
              countCache.set(key, n);
              countSpan.textContent = ` (${n})`;
            })
            .catch(() => {});
        }
      }
      return items;
    } catch (err) {
      if (key === "studios" && err.notFound) return null;
      box.style.display = "";
      ul.textContent = "";
      const li = document.createElement("li");
      li.className = "msg";
      li.textContent = err.notFound ? "Not available for this account." : `Could not load: ${err.message}`;
      ul.appendChild(li);
      return null;
    }
  });

  const [hasFeatured, ...sectionResults] = await Promise.all([featuredPromise, ...sectionPromises]);
  const projects = sectionResults[0];
  if (!hasFeatured && projects && projects.length) {
    const p = projects[0];
    setFeatured(
      {
        id: p.id,
        title: p.title || "Untitled",
        image: `https://cdn2.scratch.mit.edu/get_image/project/${p.id}_282x210.png`,
        fallback: p.image || "",
      },
      msg("featured-project")
    );
  }

  if (initialSection && SECTIONS[initialSection]) {
    showFull(initialSection, 1);
  }
}

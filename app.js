import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://xxnvnusvsqbgugvivgbq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_y2IqD4QX7FkiJmY8YuOlyg_9nPzrW4a';
const UPLOAD_WORKER_URL = 'https://jolt-upload.jolt-app.workers.dev';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.getElementById('app');

let currentUser = null;
let currentProfile = null;
let currentCommentsVideoId = null;
let feedEl = null;

async function init() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) {
    currentUser = session.user;
    await loadProfile();
    renderFeed();
  } else {
    renderAuth();
  }
}

async function loadProfile() {
  let { data } = await supabase.from('profiles').select('*').eq('id', currentUser.id).maybeSingle();
  if (!data) {
    const username = prompt('Pick a username') || ('user' + Math.floor(Math.random() * 99999));
    const { data: created } = await supabase.from('profiles').insert({ id: currentUser.id, username }).select().single();
    data = created;
  }
  currentProfile = data;
}

function renderAuth() {
  app.innerHTML = `
    <div class="auth">
      <h1>Jolt</h1>
      <input id="email" type="email" placeholder="Email" />
      <input id="password" type="password" placeholder="Password" />
      <div class="err" id="authErr"></div>
      <button id="loginBtn">Log in</button>
      <button class="link" id="toggle">Need an account? Sign up</button>
    </div>
  `;
  let mode = 'login';
  const toggle = document.getElementById('toggle');
  toggle.onclick = () => {
    mode = mode === 'login' ? 'signup' : 'login';
    document.getElementById('loginBtn').textContent = mode === 'login' ? 'Log in' : 'Create account';
    toggle.textContent = mode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Log in';
  };
  document.getElementById('loginBtn').onclick = async () => {
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const err = document.getElementById('authErr');
    err.textContent = '';
    const { error } = mode === 'login'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });
    if (error) { err.textContent = error.message; return; }
    init();
  };
}

async function renderFeed() {
  app.innerHTML = `
    <div class="topbar">
      <div class="logo">Jolt</div>
      <button id="logoutBtn">@${currentProfile.username} · Log out</button>
    </div>
    <div class="feed" id="feed"></div>
    <button class="fab" id="uploadFab">+ Post</button>
  `;
  feedEl = document.getElementById('feed');
  document.getElementById('logoutBtn').onclick = async () => {
    await supabase.auth.signOut();
    currentUser = null; currentProfile = null;
    renderAuth();
  };
  document.getElementById('uploadFab').onclick = () => document.getElementById('uploadModal').classList.add('open');
  await loadFeed();
}

async function loadFeed() {
  const { data: videos, error } = await supabase
    .from('videos')
    .select('id, user_id, video_url, caption, views, created_at, profiles(username)')
    .order('created_at', { ascending: false });
  if (error) { console.error(error); return; }
  if (!videos.length) {
    feedEl.innerHTML = `<div class="empty">No videos yet. Tap "+ Post" to upload the first one.</div>`;
    return;
  }

  // Batch fetch likes/comments/follows ONCE instead of per-video
  const videoIds = videos.map(v => v.id);
  const userIds = [...new Set(videos.map(v => v.user_id))];

  const [{ data: allLikes }, { data: allComments }, { data: myLikes }, { data: myFollows }] = await Promise.all([
    supabase.from('likes').select('video_id').in('video_id', videoIds),
    supabase.from('comments').select('video_id').in('video_id', videoIds),
    supabase.from('likes').select('video_id').in('video_id', videoIds).eq('user_id', currentUser.id),
    supabase.from('follows').select('following_id').eq('follower_id', currentUser.id).in('following_id', userIds),
  ]);

  const likeCounts = {};
  (allLikes || []).forEach(l => likeCounts[l.video_id] = (likeCounts[l.video_id] || 0) + 1);
  const commentCounts = {};
  (allComments || []).forEach(c => commentCounts[c.video_id] = (commentCounts[c.video_id] || 0) + 1);
  const likedSet = new Set((myLikes || []).map(l => l.video_id));
  const followingSet = new Set((myFollows || []).map(f => f.following_id));

  feedEl.innerHTML = '';
  for (const v of videos) {
    const card = document.createElement('div');
    card.className = 'card';
    card.dataset.videoId = v.id;

    const video = document.createElement('video');
    video.src = v.video_url;
    video.playsInline = true;
    video.loop = true;
    video.muted = false;
    video.preload = 'metadata';
    card.appendChild(video);

    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="meta">
        <div class="user">@${v.profiles?.username || 'user'}</div>
        <div class="cap">${v.caption || ''}</div>
      </div>
      <div class="actions">
        <button class="act like ${likedSet.has(v.id) ? 'liked' : ''}" title="Like">❤️<span>${likeCounts[v.id] || 0}</span></button>
        <button class="act comment" title="Comments">💬<span>${commentCounts[v.id] || 0}</span></button>
        <button class="act follow ${followingSet.has(v.user_id) ? 'followed' : ''}" title="Follow">➕<span>${followingSet.has(v.user_id) ? 'Following' : 'Follow'}</span></button>
        <button class="act views" title="Views">👁️<span>${v.views || 0}</span></button>
      </div>
    `;
    card.appendChild(overlay);

    const likeBtn = overlay.querySelector('.like');
    likeBtn.onclick = async () => {
      const isLiked = likedSet.has(v.id);
      if (isLiked) {
        await supabase.from('likes').delete().eq('video_id', v.id).eq('user_id', currentUser.id);
        likedSet.delete(v.id);
        likeCounts[v.id] = Math.max(0, (likeCounts[v.id] || 1) - 1);
        likeBtn.classList.remove('liked');
      } else {
        await supabase.from('likes').insert({ video_id: v.id, user_id: currentUser.id });
        likedSet.add(v.id);
        likeCounts[v.id] = (likeCounts[v.id] || 0) + 1;
        likeBtn.classList.add('liked');
      }
      likeBtn.querySelector('span').textContent = likeCounts[v.id] || 0;
    };

    overlay.querySelector('.comment').onclick = () => openComments(v.id);

    const followBtn = overlay.querySelector('.follow');
    followBtn.onclick = async () => {
      if (v.user_id === currentUser.id) return;
      const isFollowing = followingSet.has(v.user_id);
      if (isFollowing) {
        await supabase.from('follows').delete().eq('following_id', v.user_id).eq('follower_id', currentUser.id);
        followingSet.delete(v.user_id);
        followBtn.classList.remove('followed');
        followBtn.querySelector('span').textContent = 'Follow';
      } else {
        await supabase.from('follows').insert({ following_id: v.user_id, follower_id: currentUser.id });
        followingSet.add(v.user_id);
        followBtn.classList.add('followed');
        followBtn.querySelector('span').textContent = 'Following';
      }
    };

    const io = new IntersectionObserver(async (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          video.play().catch(() => {});
          if (!video.dataset.viewed) {
            video.dataset.viewed = '1';
            await supabase.rpc('increment_video_views', { vid_id: v.id });
            const span = overlay.querySelector('.views span');
            if (span) span.textContent = (Number(v.views) || 0) + 1;
          }
        } else {
          video.pause();
        }
      }
    }, { threshold: 0.6 });
    io.observe(card);

    feedEl.appendChild(card);
  }
}

async function openComments(videoId) {
  currentCommentsVideoId = videoId;
  const modal = document.getElementById('commentsModal');
  const list = document.getElementById('commentsList');
  modal.classList.add('open');
  list.innerHTML = 'Loading...';
  const { data: comments } = await supabase
    .from('comments')
    .select('*, profiles(username)')
    .eq('video_id', videoId)
    .order('created_at', { ascending: true });
  list.innerHTML = comments.length
    ? comments.map(c => `<div class="comment"><b>@${c.profiles.username}</b>${escapeHtml(c.body)}</div>`).join('')
    : '<div class="empty">No comments yet.</div>';
  list.scrollTop = list.scrollHeight;
}

document.getElementById('sendComment').onclick = async () => {
  const input = document.getElementById('commentInput');
  const body = input.value.trim();
  if (!body || !currentCommentsVideoId) return;
  await supabase.from('comments').insert({ video_id: currentCommentsVideoId, user_id: currentUser.id, body });
  input.value = '';
  openComments(currentCommentsVideoId);
};

document.getElementById('closeComments').onclick = () => document.getElementById('commentsModal').classList.remove('open');
document.getElementById('closeUpload').onclick = () => document.getElementById('uploadModal').classList.remove('open');

document.getElementById('postBtn').onclick = async () => {
  const fileInput = document.getElementById('videoFile');
  const caption = document.getElementById('captionInput').value.trim();
  const file = fileInput.files[0];
  if (!file) return alert('Pick a video first');

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) return alert('Session expired. Please log in again.');

  const form = new FormData();
  form.append('file', file);
  form.append('kind', 'video');
  form.append('ext', (file.name.split('.').pop() || 'mp4').toLowerCase());
  form.append('fileId', crypto.randomUUID());

  const res = await fetch(`${UPLOAD_WORKER_URL}/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) return alert('Upload failed: ' + (data.error || res.status));

  const { error: dbErr } = await supabase.from('videos').insert({
    user_id: currentUser.id,
    video_url: data.url,
    caption,
  });
  if (dbErr) return alert('Post failed: ' + dbErr.message);

  document.getElementById('uploadModal').classList.remove('open');
  fileInput.value = '';
  document.getElementById('captionInput').value = '';
  loadFeed();
};

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

init();
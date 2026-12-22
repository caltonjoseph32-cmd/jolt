import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://xxnvnusvsqbgugvivgbq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_y2IqD4QX7FkiJmY8YuOlyg_9nPzrW4a';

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
    .select('*, profiles(username)')
    .order('created_at', { ascending: false });
  if (error) { console.error(error); return; }
  if (!videos.length) {
    feedEl.innerHTML = `<div class="empty">No videos yet. Tap "+ Post" to upload the first one.</div>`;
    return;
  }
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

    const { count: likeCount } = await supabase.from('likes').select('*', { count: 'exact', head: true }).eq('video_id', v.id);
    const { count: commentCount } = await supabase.from('comments').select('*', { count: 'exact', head: true }).eq('video_id', v.id);
    const { data: likedRow } = await supabase.from('likes').select('*').eq('video_id', v.id).eq('user_id', currentUser.id).maybeSingle();
    const { data: followRow } = await supabase.from('follows').select('*').eq('following_id', v.user_id).eq('follower_id', currentUser.id).maybeSingle();

    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="meta">
        <div class="user">@${v.profiles.username}</div>
        <div class="cap">${v.caption || ''}</div>
      </div>
      <div class="actions">
        <button class="act like ${likedRow ? 'liked' : ''}" title="Like">❤️<span>${likeCount || 0}</span></button>
        <button class="act comment" title="Comments">💬<span>${commentCount || 0}</span></button>
        <button class="act follow ${followRow ? 'followed' : ''}" title="Follow">➕<span>${followRow ? 'Following' : 'Follow'}</span></button>
        <button class="act views" title="Views">👁️<span>${v.views || 0}</span></button>
      </div>
    `;
    card.appendChild(overlay);

    const likeBtn = overlay.querySelector('.like');
    likeBtn.onclick = async () => {
      const { data: existing } = await supabase.from('likes').select('*').eq('video_id', v.id).eq('user_id', currentUser.id).maybeSingle();
      if (existing) {
        await supabase.from('likes').delete().eq('video_id', v.id).eq('user_id', currentUser.id);
        likeBtn.classList.remove('liked');
      } else {
        await supabase.from('likes').insert({ video_id: v.id, user_id: currentUser.id });
        likeBtn.classList.add('liked');
      }
      const { count } = await supabase.from('likes').select('*', { count: 'exact', head: true }).eq('video_id', v.id);
      likeBtn.querySelector('span').textContent = count || 0;
    };

    overlay.querySelector('.comment').onclick = () => openComments(v.id);

    const followBtn = overlay.querySelector('.follow');
    followBtn.onclick = async () => {
      if (v.user_id === currentUser.id) return;
      const { data: existing } = await supabase.from('follows').select('*').eq('following_id', v.user_id).eq('follower_id', currentUser.id).maybeSingle();
      if (existing) {
        await supabase.from('follows').delete().eq('following_id', v.user_id).eq('follower_id', currentUser.id);
        followBtn.classList.remove('followed');
        followBtn.querySelector('span').textContent = 'Follow';
      } else {
        await supabase.from('follows').insert({ following_id: v.user_id, follower_id: currentUser.id });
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
            const { data: fresh } = await supabase.from('videos').select('views').eq('id', v.id).single();
            await supabase.from('videos').update({ views: (fresh?.views || 0) + 1 }).eq('id', v.id);
            const span = overlay.querySelector('.views span');
            if (span) span.textContent = (fresh?.views || 0) + 1;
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
  const path = `${currentUser.id}/${Date.now()}-${file.name}`;
  const { error: upErr } = await supabase.storage.from('videos').upload(path, file, { contentType: file.type });
  if (upErr) return alert('Upload failed: ' + upErr.message);
  const { data: pub } = supabase.storage.from('videos').getPublicUrl(path);
  const { error: dbErr } = await supabase.from('videos').insert({
    user_id: currentUser.id,
    video_url: pub.publicUrl,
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
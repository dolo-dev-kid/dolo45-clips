// Dolo45 Clips Live — Goin Global WebRTC broadcast merged in.
// Host: getUserMedia/getDisplayMedia -> one RTCPeerConnection per viewer.
// Viewer: receive-only peer connection. Chat + viewer count via Socket.IO.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var socket = null, localStream = null, roomId = null, role = null, ice = [{ urls: 'stun:stun.l.google.com:19302' }];
  var pcs = new Map(), recorder = null;
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function status(t){ $('live-status').textContent = t; }
  function connect() {
    if (socket) return socket;
    socket = io();
    socket.on('live:rooms', renderRooms);
    socket.on('live:viewers', function(d){ $('viewer-count').textContent = d.count; });
    socket.on('live:chat', addChat);
    socket.on('live:ended', function(){ status('Stream ended.'); stopLocal(); });
    socket.on('live:denied', function(d){ status(d.reason || 'Could not join'); });
    socket.on('live:viewer-left', function(d){ var pc=pcs.get(d.socketId); if(pc){pc.close();pcs.delete(d.socketId);} });
    socket.on('live:answer', async function(d){ var pc=pcs.get(d.from); if(pc) await pc.setRemoteDescription(d.answer); });
    socket.on('live:ice', async function(d){ var pc=pcs.get(d.from); if(pc&&d.candidate){try{await pc.addIceCandidate(d.candidate);}catch(e){}} });
    socket.on('live:offer', async function(d){ // viewer side
      var pc = new RTCPeerConnection({ iceServers: ice }); pcs.set(d.from, pc);
      pc.ontrack = function(e){ $('stage-video').srcObject = e.streams[0]; };
      pc.onicecandidate = function(e){ if(e.candidate) socket.emit('live:ice',{to:d.from,candidate:e.candidate}); };
      await pc.setRemoteDescription(d.offer);
      var ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
      socket.emit('live:answer', { to: d.from, answer: ans });
    });
    socket.on('live:viewer-joined', async function(d){ // host side
      if (!localStream) return;
      var pc = new RTCPeerConnection({ iceServers: ice }); pcs.set(d.socketId, pc);
      localStream.getTracks().forEach(function(t){ pc.addTrack(t, localStream); });
      pc.onicecandidate = function(e){ if(e.candidate) socket.emit('live:ice',{to:d.socketId,candidate:e.candidate}); };
      var offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      socket.emit('live:offer', { to: d.socketId, offer: offer });
    });
    socket.on('restream:started', startRecorder);
    socket.on('restream:error', function(d){ status('Restream: ' + d.reason); });
    return socket;
  }
  function renderRooms(rooms) {
    var box = $('live-rooms');
    if (!rooms || !rooms.length) { box.innerHTML = '<p class="note">Nobody live yet — be the first. Hit GO LIVE.</p>'; return; }
    box.innerHTML = rooms.map(function(r){
      return '<div class="room-card"><span class="live-badge">● LIVE</span> <strong>'+esc(r.title)+'</strong>' +
        '<div class="note">'+esc(r.host)+' · '+esc(r.category)+' · 👁 '+r.viewers+' watching</div>' +
        '<button class="btn watch-btn" data-room="'+esc(r.id)+'">Watch</button></div>';
    }).join('');
    box.querySelectorAll('.watch-btn').forEach(function(b){ b.onclick = function(){ watch(b.dataset.room); }; });
  }
  function addChat(m){ var c=$('live-chat'); c.innerHTML += '<div><strong>'+esc(m.user)+':</strong> '+esc(m.text)+'</div>'; c.scrollTop=c.scrollHeight; }
  async function goLive(screen) {
    try {
      localStream = screen
        ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
        : await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: true });
    } catch (e) { status('Camera/mic blocked — allow access in your browser, then GO LIVE again.'); return; }
    $('stage-video').srcObject = localStream; $('stage-video').muted = true;
    connect(); role = 'host';
    socket.emit('live:go', { name: $('live-name').value, title: $('live-title').value, category: $('live-category').value });
    socket.once('live:hosting', function(d){
      roomId = d.roomId; ice = d.iceServers || ice;
      $('live-badge').style.display='inline-block'; $('end-live').style.display='inline-block';
      status('🔴 You are LIVE on Dolo45 Clips — share this page, viewers tap Watch.' + (d.restream ? ' Restream ready.' : ''));
      if ($('restream-toggle').checked) socket.emit('restream:start');
    });
  }
  function watch(id) {
    connect(); role = 'viewer'; roomId = id; $('stage-video').muted = false;
    socket.emit('live:watch', { roomId: id, name: $('live-name').value });
    socket.once('live:joined', function(d){
      ice = d.iceServers || ice; $('live-badge').style.display='inline-block';
      $('stage-title').textContent = d.title + ' — ' + d.host;
      $('live-chat').innerHTML=''; (d.chat||[]).forEach(addChat);
      status('Watching live. Chat below 👇');
    });
  }
  function startRecorder(){
    if (!localStream || !window.MediaRecorder) return;
    recorder = new MediaRecorder(localStream, { mimeType: 'video/webm' });
    recorder.ondataavailable = async function(ev){ if(ev.data && ev.data.size && socket) socket.emit('restream:chunk', await ev.data.arrayBuffer()); };
    recorder.start(1000); status('🔴 LIVE + Restream relay on.');
  }
  function stopLocal(){
    pcs.forEach(function(pc){pc.close();}); pcs.clear();
    if (recorder) { try{recorder.stop();}catch(e){} recorder=null; }
    if (localStream) { localStream.getTracks().forEach(function(t){t.stop();}); localStream=null; }
    $('stage-video').srcObject=null; $('live-badge').style.display='none'; $('end-live').style.display='none';
    $('viewer-count').textContent='0'; role=null; roomId=null;
  }
  document.addEventListener('DOMContentLoaded', function(){
    connect();
    $('go-live').onclick = function(){ goLive(false); };
    $('go-live-screen').onclick = function(){ goLive(true); };
    $('end-live').onclick = function(){ if(socket){socket.emit('restream:stop');socket.emit('live:end');} stopLocal(); status('Stream ended.'); };
    $('mute-btn').onclick = function(){ if(localStream) localStream.getAudioTracks().forEach(function(t){t.enabled=!t.enabled;}); };
    $('cam-btn').onclick = function(){ if(localStream) localStream.getVideoTracks().forEach(function(t){t.enabled=!t.enabled;}); };
    $('chat-send').onclick = sendChat;
    $('chat-input').addEventListener('keydown', function(e){ if(e.key==='Enter') sendChat(); });
    function sendChat(){ var v=$('chat-input').value.trim(); if(v&&socket&&roomId){socket.emit('live:chat',{text:v});$('chat-input').value='';} }
    fetch('/api/live/config').then(function(r){return r.json();}).then(function(d){
      if(!d.turnConfigured) $('turn-note').textContent='Heads up: no TURN server set yet — most viewers connect fine, some strict networks may not until TURN_URL is added in Render.';
    }).catch(function(){});
  });
})();

// --- Proprietary analytics beacon (Legendary Legacy, 25 Dec 2026) ---
(function(){try{var q=new URLSearchParams(location.search);var ref=(q.get('ref')||'').toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,24);if(ref)localStorage.setItem('ll_ref',ref);ref=localStorage.getItem('ll_ref')||'DOLO45';var v=localStorage.getItem('ll_vid');if(!v){v=Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem('ll_vid',v)}fetch('/api/track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'visit',ref:ref,item:location.pathname,visitor:v}),keepalive:true}).catch(function(){});}catch(e){}})();

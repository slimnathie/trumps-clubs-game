const socket = io();
const $ = id => document.getElementById(id);
const suits = { clubs:'♣', diamonds:'♦', hearts:'♥', spades:'♠' };
const redSuit = suit => suit === 'hearts' || suit === 'diamonds';
let state = null;
let rooms = [];
let presence = [];
let createPublic = false;
let unread = 0;
let lastChatId = null;
let chatRoomCode = null;
let chatChannel = 'chat';
let audioEnabled = localStorage.getItem('ltsSound') !== 'off';
let timerTick = null;

const profile = {
  name: localStorage.getItem('ltsName') || '',
  friendCode: localStorage.getItem('ltsFriendCode') || makeFriendCode(),
  friends: JSON.parse(localStorage.getItem('ltsFriends') || '[]'),
  matchesWon: Number(localStorage.getItem('ltsMatchesWon') || 0)
};
localStorage.setItem('ltsFriendCode', profile.friendCode);
$('name').value = profile.name;
$('myFriendCode').textContent = profile.friendCode;
$('myMatchesWon').textContent = profile.matchesWon;
updateSoundButton();

function shortName(name,max=10){const value=String(name||'Player');return value.length>max?`${value.slice(0,max-1)}…`:value;}
function makeFriendCode(){
  const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({length:8},()=>chars[Math.floor(Math.random()*chars.length)]).join('');
}
function saveProfile(){
  profile.name = $('name').value.trim();
  localStorage.setItem('ltsName',profile.name);
  localStorage.setItem('ltsFriends',JSON.stringify(profile.friends));
  socket.emit('registerPresence',{name:profile.name,friendCode:profile.friendCode});
}
function act(event,payload={}){return new Promise(resolve=>socket.emit(event,payload,resolve));}
function toast(text){const el=$('toast');el.textContent=text;el.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove('show'),2200);}
function showScreen(id){
  document.querySelectorAll('.screen').forEach(x=>x.classList.toggle('active',x.id===id));
  if(id==='home'){
    document.body.classList.remove('in-match');
    closeChat(false);
    unread=0; lastChatId=null; chatRoomCode=null;
    $('chatInput').value='';
  }
}
function updateSoundButton(){
  $('soundToggle').textContent=audioEnabled?'🔊':'🔇';
  $('soundToggle').setAttribute('aria-pressed',String(audioEnabled));
}
function setText(el,value){if(el.textContent!==String(value))el.textContent=value;}
function sound(kind='tap'){
  if(!audioEnabled) return;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if(!AudioContext)return;
  const ctx = sound.ctx || (sound.ctx = new AudioContext());
  const osc=ctx.createOscillator(), gain=ctx.createGain();
  const map={tap:[380,.025],card:[220,.045],win:[620,.12],message:[480,.06]};
  const [freq,dur]=map[kind]||map.tap; osc.frequency.value=freq; gain.gain.setValueAtTime(.025,ctx.currentTime); gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+dur); osc.connect(gain).connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime+dur);
}
function cardEl(card,button=false){
  const el=document.createElement(button?'button':'div');
  el.className=`playing-card ${redSuit(card.suit)?'red':''}`;
  el.innerHTML=`<span class="corner"><b>${card.rank}</b><small>${suits[card.suit]}</small></span><span class="suit">${suits[card.suit]}</span><span class="corner bottom"><b>${card.rank}</b><small>${suits[card.suit]}</small></span>`;
  el.setAttribute('aria-label',`${card.rank} of ${card.suit}`);
  el.dataset.cardId=card.id;
  if(button)el.type='button';
  return el;
}
function currentName(){saveProfile();return profile.name;}
function commonPayload(){return {name:currentName(),friendCode:profile.friendCode,matchesWon:profile.matchesWon};}
function storeSession(code,token){localStorage.setItem('ltsSession',JSON.stringify({code,reconnectToken:token}));}
function clearSession(){localStorage.removeItem('ltsSession');}

socket.on('connect',()=>{
  saveProfile();
  const session=JSON.parse(localStorage.getItem('ltsSession')||'null');
  if(session) act('rejoinRoom',session).then(r=>{if(r?.error)clearSession();});
});
socket.on('disconnect',()=>{ $('sendChat').disabled=false; });
socket.on('publicRooms',r=>{rooms=r;renderPublicRooms();});
socket.on('friendPresence',p=>{presence=p;renderFriends();});
socket.on('gameInvite',invite=>{
  toast(`${invite.from} invited you to ${invite.roomName}`);
  if(confirm(`${invite.from} invited you to ${invite.roomName}. Join now?`)) joinCode(invite.roomCode);
});
socket.on('matchWon',({matchesWon})=>{ profile.matchesWon=Math.max(profile.matchesWon,Number(matchesWon)||0); localStorage.setItem('ltsMatchesWon',profile.matchesWon); $('myMatchesWon').textContent=profile.matchesWon; });
socket.on('state',s=>{
  const oldTrick=state?.trick?.length||0;
  state=s; showScreen('game');
  if(state.me?.reconnectToken) storeSession(state.code,state.me.reconnectToken);
  if((state.trick?.length||0)>oldTrick) sound('card');
  updateChatUnread();
  renderGame();
});

function renderPublicRooms(){
  const wrap=$('publicRooms');wrap.innerHTML='';
  if(!rooms.length){wrap.className='room-list empty-state';wrap.textContent='No public games yet.';return;}
  wrap.className='room-list';rooms.forEach(room=>{
    const el=document.createElement('article');el.className='room-card';
    el.innerHTML=`<div><strong>${escapeHtml(room.name)}</strong><span>${escapeHtml(room.hostName)} · ${room.playerCount}/${room.maxPlayers} players</span></div>`;
    const b=document.createElement('button');b.className='secondary';b.textContent='Join';b.onclick=()=>joinCode(room.code);el.appendChild(b);wrap.appendChild(el);
  });
}
function friendStatus(code){return presence.find(p=>p.friendCode===code);}
function renderFriends(){
  const wrap=$('friendsList');wrap.innerHTML='';
  if(!profile.friends.length){wrap.className='friend-list empty-state';wrap.textContent='Add a friend using their code.';return;}
  wrap.className='friend-list';profile.friends.forEach(friend=>{
    const online=friendStatus(friend.code);const el=document.createElement('article');el.className=`friend-card ${online?'':'offline'}`;
    el.innerHTML=`<div><strong><span class="online-dot"></span>${escapeHtml(friend.name||friend.code)}</strong><span>${online?'Online':'Offline'} · ${friend.code}</span></div>`;
    const del=document.createElement('button');del.className='ghost small';del.textContent='Remove';del.onclick=()=>{profile.friends=profile.friends.filter(f=>f.code!==friend.code);saveProfile();renderFriends();};el.appendChild(del);wrap.appendChild(el);
  });
  renderInviteFriends();
}
function renderInviteFriends(){
  const wrap=$('inviteFriendList');if(!wrap)return;wrap.innerHTML='';
  profile.friends.forEach(friend=>{
    const online=friendStatus(friend.code);const el=document.createElement('article');el.className=`friend-card ${online?'':'offline'}`;
    el.innerHTML=`<div><strong>${escapeHtml(friend.name||friend.code)}</strong><span>${online?'Online':'Offline'}</span></div>`;
    const b=document.createElement('button');b.className='secondary';b.textContent='Invite';b.disabled=!online;b.onclick=async()=>{const r=await act('inviteFriend',{friendCode:friend.code,roomCode:state.code});toast(r?.error||'Invitation sent');};el.appendChild(b);wrap.appendChild(el);
  });
  if(!profile.friends.length)wrap.innerHTML='<div class="empty-state">Add friends from the home screen first.</div>';
}
function joinCode(code){
  const name=currentName();if(!name){$('homeError').textContent='Enter your name first.';return;}
  act('joinRoom',{...commonPayload(),code}).then(r=>{if(r?.error)$('homeError').textContent=r.error;else storeSession(code,r.reconnectToken);});
}
function updateTimer(){
  if(!state?.turnDeadline || !['playing','chooseTrump'].includes(state.phase)){$('turnTimer').hidden=true;return;}
  const seconds=Math.max(0,Math.ceil((state.turnDeadline-Date.now())/1000));
  const current=state.players.find(p=>p.id===state.currentPlayerId);
  $('turnTimer').hidden=false;
  $('timerSeconds').textContent=seconds;
  $('timerPlayer').textContent=state.currentPlayerId===state.me?.id?'Your turn':`${current?.name||'Player'}'s turn`;
  $('turnTimer').style.setProperty('--timer-progress',`${Math.max(0,Math.min(100,seconds/30*100))}%`);
  $('turnTimer').classList.toggle('urgent',seconds<=10);
}
function restartTimerDisplay(){clearInterval(timerTick);updateTimer();timerTick=setInterval(updateTimer,250);}
function renderGame(){
  $('roomName').textContent=state.roomName;$('roomCode').textContent=state.code;$('bigRoomCode').textContent=state.code;
  const inMatch=state.phase!=='lobby';
  document.body.classList.toggle('in-match',inMatch);
  $('lobby').hidden=inMatch;$('table').hidden=!inMatch;
  // The winner overlay is outside the table section, so it must be cleared
  // explicitly when a rematch returns the room to the lobby.
  if(state.phase!=='gameOver'){
    $('winnerOverlay').hidden=true;
    $('winnerOverlay').dataset.winner='';
  }
  renderChat();
  if(state.phase==='lobby')renderLobby();else renderTable();
  restartTimerDisplay();
}
function renderLobby(){
  const connected=state.players.filter(p=>p.connected);
  const readyCount=connected.filter(p=>p.ready).length;
  $('lobbyStatus').textContent=`${readyCount}/${connected.length} ready · ${state.isPublic?'Public':'Private'}`;
  const wrap=$('lobbyPlayers');wrap.innerHTML='';state.players.forEach(p=>{
    const el=document.createElement('div');el.className=`player-row ${p.ready?'is-ready':''}`;
    el.innerHTML=`<div class="player-name-badge" title="${escapeHtml(p.name)}">${escapeHtml(shortName(p.name))}</div><div><strong>${p.id===state.me.id?'You':escapeHtml(shortName(p.name,14))}</strong><span>${p.isHost?'Host · ':''}${!p.connected?'Disconnected':p.ready?'Ready ✓':'Not ready'} · ${p.matchesWon||0} match win${(p.matchesWon||0)===1?'':'s'}</span></div>`;
    wrap.appendChild(el);
  });
  const ready=$('readyButton');
  ready.hidden=false;
  ready.textContent=state.me?.ready?'Ready ✓ — tap to cancel':'I’m ready';
  ready.classList.toggle('active',Boolean(state.me?.ready));
  const start=$('start');
  start.hidden=state.hostId!==socket.id;
  const allReady=connected.length>=2&&connected.every(p=>p.ready);
  start.disabled=!allReady;
  start.textContent=allReady?'Start game':`Waiting for players (${readyCount}/${connected.length})`;
}
function renderTable(){
  setText($('roundLabel'),`Round ${state.round} · ${state.cardsPerPlayer} card${state.cardsPerPlayer===1?'':'s'}`);
  setText($('message'),state.message||'');
  setText($('trump'),state.trumpSuit?`${suits[state.trumpSuit]} ${state.trumpSuit}`:'Not chosen');
  setText($('myTricks'),state.me?.tricks||0);
  setText($('cardsLeft'),state.me?.hand?.length||0);
  setText($('doggie'),state.me?.doggieLifeGranted?'Doggie life saved you':state.me?.doggieLifeUsed?'Doggie life used':state.round===1?'Doggie life available':'');
  const isTurn=['playing','chooseTrump'].includes(state.phase)&&state.currentPlayerId===state.me?.id;
  $('table').classList.toggle('my-turn',isTurn);
  $('myTrickStatus').classList.toggle('safe',state.me.tricks>0&&!state.me.eliminated);
  const opponents=$('opponents');
  opponents.innerHTML='';
  const others=state.players.filter(p=>p.id!==state.me?.id);
  opponents.style.setProperty('--opponent-cols',Math.min(4,others.length)||1);
  others.forEach(p=>{
    const el=document.createElement('div');
    const current=['playing','chooseTrump'].includes(state.phase)&&p.id===state.currentPlayerId;
    const won=state.phase==='resolvingTrick'&&p.id===state.currentPlayerId;
    el.className=`opponent${current?' current':''}${won?' won':''}${p.eliminated?' eliminated':''}`;
    const status=p.eliminated?'Out':!p.connected?'Offline':current?'Playing':won?'Won trick':p.tricks>0?'Safe':'';
    el.title=`${p.name} · ${p.tricks} tricks · ${p.handCount} cards · ${p.matchesWon||0} match wins${status?' · '+status:''}`;
    el.innerHTML=`<div class="opponent-top"><span class="mini-card" aria-label="${p.handCount} cards">${p.handCount}</span><strong class="opponent-name">${escapeHtml(p.name)}</strong></div><div class="opponent-info"><span class="opponent-tricks">${p.tricks} trick${p.tricks===1?'':'s'}</span>${status?`<span class="player-status">${status}</span>`:''}</div>`;
    opponents.appendChild(el);
  });
  renderTrick();
  $('turnedWrap').hidden=!state.turnedCard;
  const turned=$('turned');
  if(state.turnedCard&&turned.firstElementChild?.dataset.cardId!==state.turnedCard.id)turned.replaceChildren(cardEl(state.turnedCard));
  if(!state.turnedCard)turned.replaceChildren();
  const chooser=state.phase==='chooseTrump'&&state.currentPlayerId===state.me?.id;
  $('chooseTrump').hidden=!chooser;
  const sb=$('chooseTrump').querySelector('.suit-buttons');
  if(!sb.children.length)Object.keys(suits).forEach(s=>{
    const b=document.createElement('button');b.type='button';b.textContent=suits[s];b.classList.toggle('red-suit',redSuit(s));b.setAttribute('aria-label',s);
    b.onclick=async()=>{sound();const r=await act('chooseTrump',{suit:s});if(r?.error)toast(r.error);};sb.appendChild(b);
  });
  renderHand();
  $('nextRound').hidden=!(state.phase==='roundEnd'&&state.hostId===socket.id);
  $('forfeitGame').hidden=state.phase==='gameOver'||state.me?.eliminated;
  const winnerOverlay=$('winnerOverlay');
  if(state.phase==='gameOver'){
    const w=state.players.find(p=>p.id===state.winnerId);
    $('winnerName').textContent=w?.name||'A player';
    $('winnerWins').textContent=`${w?.matchesWon||0} match win${(w?.matchesWon||0)===1?'':'s'}`;
    $('playAgain').hidden=state.hostId!==socket.id;
    $('waitingForHost').hidden=state.hostId===socket.id;
    winnerOverlay.hidden=false;
    if(winnerOverlay.dataset.winner!==state.winnerId){
      winnerOverlay.dataset.winner=state.winnerId||'';
      closeChat(false);
      sound('win');
    }
  }else{winnerOverlay.hidden=true;winnerOverlay.dataset.winner='';}
}
function renderTrick(){
  const wrap=$('trick').querySelector('.trick-cards');
  const entries=state.trick;
  const existing=new Map([...wrap.querySelectorAll('.played-card')].map(el=>[el.dataset.cardId,el]));
  const ids=new Set(entries.map(t=>t.card.id));
  for(const [id,el] of existing)if(!ids.has(id))el.remove();
  if(!entries.length){
    if(!wrap.querySelector('.placeholder')){
      const p=document.createElement('span');p.className='placeholder';wrap.appendChild(p);
    }
    setText(wrap.querySelector('.placeholder'),state.phase==='chooseTrump'?'Waiting for trump…':state.phase==='roundEnd'?'Round complete':'Waiting for the lead…');
  }else{
    wrap.querySelector('.placeholder')?.remove();
    entries.forEach(t=>{
      let el=existing.get(t.card.id);
      if(!el){
        el=document.createElement('div');el.className='played-card';el.dataset.cardId=t.card.id;
        el.appendChild(cardEl(t.card));
        const name=document.createElement('small');name.textContent=t.playerId===state.me.id?'You':state.players.find(p=>p.id===t.playerId)?.name||'';name.title=name.textContent;
        el.appendChild(name);wrap.appendChild(el);
      }
      el.classList.toggle('winning-card',state.phase==='resolvingTrick'&&t.playerId===state.currentPlayerId);
    });
  }
  wrap.style.setProperty('--trick-cols',Math.min(4,entries.length)||1);
  wrap.style.setProperty('--trick-rows',Math.ceil(entries.length/4)||1);
}
function renderHand(){
  const wrap=$('hand');
  const isTurn=state.phase==='playing'&&state.currentPlayerId===state.me?.id;
  const ledSuit=state.trick[0]?.card.suit;
  const hand=state.me.hand;
  const hasLed=ledSuit&&hand.some(c=>c.suit===ledSuit);
  const existing=new Map([...wrap.querySelectorAll('button')].map(el=>[el.dataset.cardId,el]));
  const ids=new Set(hand.map(c=>c.id));
  for(const [id,el] of existing)if(!ids.has(id))el.remove();
  hand.forEach((card,i)=>{
    const ok=isTurn&&(!ledSuit||!hasLed||card.suit===ledSuit);
    const el=existing.get(card.id)||cardEl(card,true);
    el.disabled=!ok;
    el.classList.toggle('playable',ok);
    el.classList.toggle('illegal',isTurn&&!ok);
    el.classList.toggle('is-trump',card.suit===state.trumpSuit);
    el.onclick=async()=>{sound('card');const r=await act('playCard',{cardId:card.id});if(r?.error)toast(r.error);};
    if(wrap.children[i]!==el)wrap.insertBefore(el,wrap.children[i]||null);
  });
  wrap.classList.toggle('empty-hand',!hand.length);
  let hint='Waiting for your turn';
  if(state.me.eliminated)hint='You’re out — watch or chat.';
  else if(state.phase==='roundEnd')hint=state.me.tricks>0?'You survived this round.':state.me.doggieLifeGranted?'Doggie life saved you!':'Round complete.';
  else if(state.phase==='chooseTrump'&&state.currentPlayerId===state.me.id)hint='Look at your cards, then choose trump.';
  else if(isTurn)hint=ledSuit&&hasLed?`Your turn — follow ${ledSuit}.`:'Your turn — play any card.';
  else if(state.phase==='resolvingTrick')hint='Trick complete';
  setText($('handHint'),hint);
}
function chatEntries(channel){
  return channel==='activity'?(state.activity||state.chat.filter(m=>m.system)):state.chat.filter(m=>!m.system);
}
function refreshUnread(){
  const count=unread?String(Math.min(unread,99)):'';
  $('chatUnread').textContent=count;
  $('chatTabUnread').textContent=count;
  $('chatToggle').setAttribute('aria-label',unread?`Open chat, ${unread} unread messages`:'Open chat');
}
function updateChatUnread(){
  const entries=chatEntries('chat');
  const latest=entries.at(-1)?.id||null;
  if(chatRoomCode!==state.code){
    chatRoomCode=state.code;
    lastChatId=latest;
    unread=0;
    closeChat(false);
    $('chatInput').value='';
    selectChatChannel('chat');
  }else if(latest!==lastChatId){
    const index=lastChatId?entries.findIndex(m=>m.id===lastChatId):-1;
    const incoming=entries.slice(index+1).filter(m=>m.playerId!==state.me?.id);
    if(incoming.length){
      if(!$('chatDrawer').classList.contains('open')||chatChannel!=='chat')unread+=incoming.length;
      sound('message');
    }
    lastChatId=latest;
  }
  refreshUnread();
}
function renderMessages(id,entries,channel){
  const wrap=$(id);
  const key=entries.map(m=>m.id).join(',');
  if(wrap.dataset.key===key)return;
  const nearBottom=wrap.scrollHeight-wrap.scrollTop-wrap.clientHeight<40;
  const prevTop=wrap.scrollTop;
  wrap.dataset.key=key;
  wrap.replaceChildren();
  if(!entries.length){
    const empty=document.createElement('p');empty.className='chat-empty';
    empty.textContent=channel==='chat'?'No messages yet. Say hello!':'Game actions will appear here.';
    wrap.appendChild(empty);
  }
  entries.forEach(m=>{
    const el=document.createElement('div');el.className=`chat-message ${channel==='activity'?'system':m.playerId===state.me?.id?'mine':''}`;
    if(channel==='chat'){
      const name=document.createElement('b');name.textContent=m.playerId===state.me?.id?'You':m.name;el.appendChild(name);
    }
    const body=document.createElement('span');body.textContent=m.text;el.appendChild(body);
    if(m.at){
      const time=document.createElement('time');time.dateTime=new Date(m.at).toISOString();
      time.textContent=new Date(m.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});el.appendChild(time);
    }
    wrap.appendChild(el);
  });
  wrap.scrollTop=nearBottom?wrap.scrollHeight:prevTop;
}
function renderChat(){
  renderMessages('chatMessages',chatEntries('chat'),'chat');
  renderMessages('activityMessages',chatEntries('activity'),'activity');
}
function selectChatChannel(channel){
  chatChannel=channel;
  const chat=channel==='chat';
  $('chatTab').setAttribute('aria-selected',String(chat));
  $('activityTab').setAttribute('aria-selected',String(!chat));
  $('chatTab').tabIndex=chat?0:-1;$('activityTab').tabIndex=chat?-1:0;
  $('chatPane').hidden=!chat;$('activityPane').hidden=chat;
  if(chat&&$('chatDrawer').classList.contains('open')){unread=0;refreshUnread();}
  const messages=$(chat?'chatMessages':'activityMessages');
  messages.scrollTop=messages.scrollHeight;
}
function resizeChatForKeyboard(){
  const viewport=window.visualViewport;
  if(!viewport)return;
  const offset=Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop);
  $('chatDrawer').style.setProperty('--keyboard-offset',`${offset}px`);
  $('chatDrawer').style.setProperty('--visible-height',`${viewport.height}px`);
}
window.visualViewport?.addEventListener('resize',resizeChatForKeyboard);
window.visualViewport?.addEventListener('scroll',resizeChatForKeyboard);
function openChat(){
  resizeChatForKeyboard();
  $('chatDrawer').classList.add('open');$('chatDrawer').inert=false;
  $('chatDrawer').setAttribute('aria-hidden','false');
  $('chatToggle').setAttribute('aria-expanded','true');
  selectChatChannel('chat');
  $('closeChat').focus({preventScroll:true});
}
function closeChat(restoreFocus=true){
  if(restoreFocus)$('chatToggle').focus({preventScroll:true});
  else if($('chatDrawer').contains(document.activeElement))document.activeElement.blur();
  $('chatDrawer').classList.remove('open');$('chatDrawer').inert=true;
  $('chatDrawer').setAttribute('aria-hidden','true');
  $('chatToggle').setAttribute('aria-expanded','false');
}
function escapeHtml(v){return String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}

function openRules(){ $('rulesDialog').showModal(); }
$('openRulesHome').onclick=openRules;
$('openRulesGame').onclick=openRules;
$('closeRules').onclick=()=>$('rulesDialog').close();
$('rulesDialog').addEventListener('click',e=>{if(e.target===$('rulesDialog'))$('rulesDialog').close();});

$('name').addEventListener('change',saveProfile);
document.querySelectorAll('.tab').forEach(tab=>tab.onclick=()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===tab));document.querySelectorAll('.tab-pane').forEach(x=>x.classList.toggle('active',x.id===tab.dataset.tab));});
$('copyFriendCode').onclick=async()=>{await navigator.clipboard?.writeText(profile.friendCode);toast('Friend code copied');};
$('refreshRooms').onclick=()=>socket.emit('registerPresence',{name:currentName(),friendCode:profile.friendCode});
$('openCreatePublic').onclick=()=>{createPublic=true;$('createTitle').textContent='Create public game';$('createDialog').showModal();};
$('openCreatePrivate').onclick=()=>{createPublic=false;$('createTitle').textContent='Create private game';$('createDialog').showModal();};
$('confirmCreate').onclick=async e=>{e.preventDefault();const r=await act('createRoom',{...commonPayload(),isPublic:createPublic,roomName:$('newRoomName').value,maxPlayers:$('maxPlayers').value});if(r?.error){$('homeError').textContent=r.error;return;}$('createDialog').close();storeSession(r.code,r.reconnectToken);};
$('joinPrivate').onclick=()=>joinCode($('joinCode').value);
$('addFriend').onclick=()=>{const code=$('friendCodeInput').value.trim().toUpperCase();if(!code||code===profile.friendCode)return toast('Enter a different friend code');if(!profile.friends.some(f=>f.code===code))profile.friends.push({code,name:presence.find(p=>p.friendCode===code)?.name||code});$('friendCodeInput').value='';saveProfile();renderFriends();};
$('readyButton').onclick=async()=>{const r=await act('setReady',{ready:!state.me?.ready});if(r?.error)toast(r.error);};
$('start').onclick=async()=>{const r=await act('startGame');if(r?.error)toast(r.error);};
$('nextRound').onclick=async()=>{const r=await act('nextRound');if(r?.error)toast(r.error);};
async function leaveToHome(){await act('leaveRoom');clearSession();state=null;clearInterval(timerTick);showScreen('home');}
$('leaveRoom').onclick=async()=>{if(state?.phase&&state.phase!=='lobby'&&state.phase!=='gameOver'){$('forfeitDialog').showModal();return;}await leaveToHome();};
$('forfeitGame').onclick=()=>$('forfeitDialog').showModal();
$('confirmForfeit').onclick=async e=>{e.preventDefault();const r=await act('forfeitGame');if(r?.error){toast(r.error);return;}$('forfeitDialog').close();clearSession();state=null;clearInterval(timerTick);showScreen('home');toast('Game forfeited');};

$('playAgain').onclick=async()=>{const r=await act('playAgain');if(r?.error)toast(r.error);};
$('winnerLeave').onclick=leaveToHome;
$('shareRoom').onclick=async()=>{const text=`Join my Last Trick Standing game. Room code: ${state.code}`;if(navigator.share)await navigator.share({title:'Game invite',text,url:location.origin});else{await navigator.clipboard?.writeText(`${text} ${location.origin}`);toast('Invite copied');}};
$('inviteFriends').onclick=()=>{renderInviteFriends();$('friendsDialog').showModal();};
$('soundToggle').onclick=()=>{audioEnabled=!audioEnabled;localStorage.setItem('ltsSound',audioEnabled?'on':'off');updateSoundButton();sound();};
$('chatToggle').onclick=()=>{$('chatDrawer').classList.contains('open')?closeChat():openChat();};
$('closeChat').onclick=()=>closeChat();
$('chatTab').onclick=()=>selectChatChannel('chat');
$('activityTab').onclick=()=>selectChatChannel('activity');
$('chatDrawer').addEventListener('keydown',e=>{
  if(e.key==='Escape'){e.preventDefault();closeChat();}
  if(e.target.getAttribute('role')==='tab'&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
    e.preventDefault();
    const channel=e.key==='Home'?'chat':e.key==='End'?'activity':chatChannel==='chat'?'activity':'chat';
    selectChatChannel(channel);$(channel==='chat'?'chatTab':'activityTab').focus();
  }
});
async function sendChat(){
  const input=$('chatInput');const text=input.value.trim();if(!text||$('sendChat').disabled)return;
  $('sendChat').disabled=true;
  try{const r=await act('chatMessage',{text});if(!r?.error){if(input.value.trim()===text)input.value='';}else toast(r.error);}
  finally{$('sendChat').disabled=false;}
}
$('chatCompose').addEventListener('submit',e=>{e.preventDefault();sendChat();});
renderFriends();

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Run the actual server handlers against a synchronous in-memory Socket.IO
// transport. Timers are recorded, never fired by wall clock.
function startServer() {
  let onConnection;
  let timerId = 0;
  const timers = new Map();
  const clients = new Map();
  const io = {
    on: (name, callback) => { if (name === 'connection') onConnection = callback; },
    emit() {},
    to: id => ({ emit: (event, payload) => clients.get(id)?.emit(event, payload) })
  };
  const express = Object.assign(() => ({ use() {} }), { static() {} });
  const sandbox = {
    require(name) {
      if (name === 'express') return express;
      if (name === 'http') return { createServer: () => ({ listen() {} }) };
      if (name === 'socket.io') return { Server: function () { return io; } };
      return require(name);
    },
    process: { env: {} },
    console,
    setTimeout(fn, delay) { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8'),sandbox);
  function connect(id) {
    const handlers = new Map();
    let state;
    const socket = {
      id, data: {}, on(event, callback) { handlers.set(event,callback); }, join() {}, leave() {},
      emit(event, payload) { if (event === 'state') state = JSON.parse(JSON.stringify(payload)); },
      get state() { return state; },
      act(event, payload = {}) {
        let response;
        handlers.get(event)(payload,result => { response = JSON.parse(JSON.stringify(result)); });
        return response;
      }
    };
    clients.set(id,socket);
    onConnection(socket);
    return socket;
  }
  function fireTimer(delay) {
    const [id,timer]=[...timers].find(([,t])=>t.delay===delay);
    timers.delete(id);
    timer.fn();
  }
  return { connect, fireTimer };
}
function game() {
  const server=startServer();
  const host=server.connect('host'), guest=server.connect('guest');
  const created=host.act('createRoom',{name:'Nathan',friendCode:'HOSTCODE'});
  assert.equal(created.ok,true);
  assert.equal(guest.act('joinRoom',{name:'Alex',friendCode:'GUESTCODE',code:created.code}).ok,true);
  return {server,host,guest};
}
test('Player messages and activity have separate histories and retention',()=>{
  const {host,guest}=game();
  assert.equal(host.state.chat.length,0);
  assert.ok(host.state.activity.some(m=>m.text==='Alex joined the room.'&&m.system));
  for(let i=0;i<85;i++)assert.equal(guest.act('chatMessage',{text:`Hello ${i}`}).ok,true);
  assert.equal(host.state.chat.length,80);
  assert.equal(host.state.chat[0].text,'Hello 5');
  for(let i=0;i<150;i++)host.act('setReady',{ready:i%2===0});
  assert.equal(host.state.activity.length,120);
  assert.equal(host.state.chat.length,80);
  assert.ok(host.state.chat.every(m=>!m.system));
  assert.ok(host.state.activity.every(m=>m.system));
  assert.equal(host.state.chat.at(-1).text,'Hello 84');
  assert.deepEqual(host.state.chat,guest.state.chat);
});
test('Accepted manual and timed card plays and trick results are activity events only',()=>{
  const {server,host,guest}=game();
  host.act('setReady',{ready:true});guest.act('setReady',{ready:true});
  assert.equal(host.act('startGame').ok,true);
  assert.equal(host.state.me.hand.length,7);
  assert.equal(guest.state.me.hand.length,7);
  assert.ok(host.state.activity.some(m=>m.text.includes('Round 1 begins')));
  const leader=host.state.currentPlayerId===host.state.me.id?host:guest;
  const follower=leader===host?guest:host;
  const card=leader.state.me.hand[0];
  const before=host.state.activity.length;
  assert.ok(leader.act('playCard',{cardId:'not-in-hand'}).error);
  assert.equal(host.state.activity.length,before);
  assert.equal(leader.act('playCard',{cardId:card.id}).ok,true);
  assert.equal(host.state.activity.at(-1).text,`${leader.state.me.name} played ${card.rank} of ${card.suit}.`);
  assert.equal(host.state.chat.length,0);
  assert.equal(follower.state.currentPlayerId,follower.state.me.id);
  server.fireTimer(30050);
  assert.equal(host.state.phase,'resolvingTrick');
  assert.ok(host.state.activity.some(m=>m.text.startsWith(`${follower.state.me.name} automatically played`)));
  assert.match(host.state.activity.at(-1).text,/won the trick with/);
  assert.equal(host.state.players.reduce((sum,p)=>sum+p.tricks,0),1);
  assert.equal(host.state.chat.length,0);
  server.fireTimer(1350);
  assert.equal(host.state.phase,'playing');
  assert.equal(host.state.trick.length,0);
  assert.equal(host.state.me.hand.length,6);
  assert.equal(guest.state.me.hand.length,6);
  assert.equal(guest.act('chatMessage',{text:'Nice trick!'}).ok,true);
  assert.equal(host.state.chat.at(-1).text,'Nice trick!');
  assert.ok(host.state.activity.every(m=>m.text!=='Nice trick!'));
});

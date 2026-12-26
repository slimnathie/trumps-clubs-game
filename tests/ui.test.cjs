/* Run with Playwright available: node --test tests/ui.test.cjs */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const mockSocket = `
const handlers = {};
window.actions = [];
window.testSocket = {
  id: 'host-socket',
  on: (event, callback) => handlers[event] = callback,
  emit: (event, payload, reply) => { actions.push({event,payload}); reply?.({ok:true}); },
  receive: (event, data) => handlers[event]?.(data)
};
window.io = () => testSocket;
`;
const publicDir = path.resolve(__dirname, '../public');
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/socket.io/socket.io.js') {
    res.setHeader('Content-Type', 'application/javascript');
    return res.end(mockSocket);
  }
  const files = {'/':'index.html','/app.js':'app.js','/styles.css':'styles.css'};
  const file = files[url.pathname];
  if (!file) { res.statusCode = 404; return res.end(); }
  const ext = path.extname(file);
  res.setHeader('Content-Type', {'.html':'text/html','.js':'application/javascript','.css':'text/css'}[ext]);
  res.end(fs.readFileSync(path.join(publicDir,file)));
});
let browser, base;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}), args:['--no-sandbox'] });
});
after(async () => { await browser?.close(); await new Promise(resolve=>server.close(resolve)); });

const card = (id,rank,suit) => ({id,rank,suit});
const players = ['Nathan','Alexandra','Christopher','Sebastian','Charlotte','Benjamin','Isabella','Theodore'].map((name,i) => ({
  id:`player-${i}`,name,connected:true,active:true,eliminated:false,tricks:i%3,handCount:7,matchesWon:i,isHost:i===0,ready:true
}));
const hand = ['10','A','K','Q','J','9','8'].map((rank,i)=>card(`hand-${i}`,rank,['clubs','hearts','diamonds','spades'][i%4]));
const trick = players.slice(1).map((p,i)=>({playerId:p.id,card:card(`played-${i}`,String(i+2),'clubs')}));
const message = (id,text,system=false,playerId='player-1')=>({id,text,system,playerId,name:system?'Game':'Alexandra',at:Date.now()});
const fixture = overrides => ({
  code:'ABCDE',roomName:'Friday night card table',phase:'playing',hostId:'host-socket',round:1,cardsPerPlayer:7,isPublic:false,
  currentPlayerId:players[0].id,turnDeadline:Date.now()+25000,trumpSuit:'clubs',turnedCard:card('turned','10','clubs'),
  trick,players,me:{...players[0],hand,tricks:0,reconnectToken:'token'},message:'Nathan’s turn.',
  chat:[message('chat-1','Hello everyone!')],activity:[message('event-1','Alexandra played 8 of clubs.',true)],
  ...overrides
});
async function openPage(viewport) {
  const page=await browser.newPage({viewport,deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem('ltsSound','off'));
  await page.goto(base);
  return {page,errors};
}
async function receive(page,state) {
  await page.evaluate(s=>testSocket.receive('state',s),state);
  await page.locator('#game.active').waitFor();
}
async function bounds(page, selector) {
  return page.locator(selector).evaluateAll(elements=>elements.map(e=>{
    const r=e.getBoundingClientRect();
    return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
  }));
}
async function assertFits(page,viewport,selector) {
  for(const r of await bounds(page,selector)){
    assert.ok(r.x>=-1&&r.y>=-1&&r.right<=viewport.width+1&&r.bottom<=viewport.height+1, `${selector} outside ${viewport.width}x${viewport.height}: ${JSON.stringify(r)}`);
    assert.ok(r.width>0&&r.height>0,`${selector} collapsed`);
  }
  const height=await page.evaluate(()=>document.documentElement.scrollHeight);
  assert.ok(height<=viewport.height+1,`Page scrolls: ${height} > ${viewport.height}`);
}
for(const viewport of [{width:320,height:568},{width:360,height:640},{width:390,height:844},{width:430,height:932},{width:568,height:320},{width:844,height:390},{width:1280,height:800}]){
  test(`Table and seven cards fit ${viewport.width}x${viewport.height}`,async()=>{
    const {page,errors}=await openPage(viewport);
    try{
      await receive(page,fixture({}));
      await assertFits(page,viewport,'#hand button, #forfeitGame, .opponent, .played-card, #chatToggle');
      const cards=await bounds(page,'#hand button');
      assert.equal(cards.length,7);
      assert.ok(cards.every((r,i)=>i===0||r.x>=cards[i-1].right-1),'Hand cards overlap');
      assert.ok(await page.getByRole('button',{name:'10 of clubs'}).isEnabled());
      assert.ok(await page.getByRole('button',{name:'A of hearts'}).isDisabled());
      if(process.env.SCREENSHOT_DIR&&viewport.width===390){
        await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,'mobile-table.png')});
      }
      if(process.env.SCREENSHOT_DIR&&viewport.width===1280){
        await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,'desktop-table.png')});
      }
      await page.getByRole('button',{name:'10 of clubs'}).click();
      assert.equal(await page.evaluate(()=>actions.at(-1).event),'playCard');
      await receive(page,fixture({phase:'chooseTrump',round:2,cardsPerPlayer:6,me:{...players[0],hand:hand.slice(0,6)},trick:[],trumpSuit:null,turnedCard:null}));
      await assertFits(page,viewport,'#hand button, #chooseTrump button, #forfeitGame');
      await page.getByRole('button',{name:'hearts',exact:true}).click();
      assert.equal(await page.evaluate(()=>actions.at(-1).event),'chooseTrump');
      await receive(page,fixture({phase:'resolvingTrick',trick:[...trick,{playerId:players[0].id,card:hand[0]}],me:{...players[0],hand:hand.slice(1),tricks:1}}));
      await assertFits(page,viewport,'.played-card,#hand button');
      assert.equal(await page.locator('.winning-card').count(),1);
      await receive(page,fixture({phase:'roundEnd',turnDeadline:null,trick:[],me:{...players[0],hand:[],doggieLifeGranted:true},message:'Alexandra won the round with 3 tricks. Tie cut won by Alexandra. No eliminations this round.'}));
      await assertFits(page,viewport,'#nextRound,#forfeitGame');
      await page.locator('#nextRound').click();
      assert.equal(await page.evaluate(()=>actions.at(-1).event),'nextRound');
      await receive(page,fixture({phase:'playing',me:{...players[0],hand:[],eliminated:true}}));
      assert.match(await page.locator('#handHint').textContent(),/out/);
      assert.equal(await page.locator('#forfeitGame').isVisible(),false);
      await receive(page,fixture({phase:'gameOver',winnerId:'player-0'}));
      await assertFits(page,viewport,'#playAgain,#winnerLeave');
      await page.locator('#playAgain').click();
      assert.equal(await page.evaluate(()=>actions.at(-1).event),'playAgain');
      await receive(page,fixture({phase:'lobby'}));
      assert.equal(await page.locator('#winnerOverlay').isVisible(),false);
      assert.equal(await page.locator('#table').isVisible(),false);
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  });
}
test('Chat opens on conversation; activity never creates unread chat badges',async()=>{
  const {page,errors}=await openPage({width:390,height:844});
  try{
    const initial=fixture({});
    await receive(page,initial);
    assert.equal(await page.locator('#chatUnread').textContent(),'');
    await receive(page,{...initial,activity:[...initial.activity,message('event-2','Nathan played 10 of clubs.',true)]});
    assert.equal(await page.locator('#chatUnread').textContent(),'');
    await page.locator('#chatToggle').click();
    assert.equal(await page.locator('#chatTab').getAttribute('aria-selected'),'true');
    assert.match(await page.locator('#chatMessages').textContent(),/Hello everyone!/);
    assert.doesNotMatch(await page.locator('#chatMessages').textContent(),/played/);
    await page.locator('#activityTab').click();
    assert.match(await page.locator('#activityMessages').textContent(),/Nathan played/);
    assert.equal(await page.locator('#chatInput').isVisible(),false);
    await receive(page,{...initial,chat:[message('chat-2','New message')]});
    assert.equal(await page.locator('#chatUnread').textContent(),'1');
    await page.locator('#activityTab').press('ArrowLeft');
    assert.equal(await page.locator('#chatTab').getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('#chatUnread').textContent(),'');
    await page.locator('#chatInput').fill('Great hand!');
    await page.locator('#chatInput').press('Enter');
    assert.equal(await page.evaluate(()=>actions.at(-1).payload.text),'Great hand!');
    if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,'mobile-chat.png')});
    await page.locator('#activityTab').click();
    await page.locator('#closeChat').click();
    await page.locator('#chatToggle').click();
    assert.equal(await page.locator('#chatTab').getAttribute('aria-selected'),'true');
    await page.locator('#closeChat').press('Escape');
    assert.equal(await page.locator('#chatToggle').getAttribute('aria-expanded'),'false');
    await receive(page,{...initial,code:'NEW12',chat:[message('chat-3','Existing message')]});
    assert.equal(await page.locator('#chatUnread').textContent(),'');
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
});

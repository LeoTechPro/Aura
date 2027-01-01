// An isolated WebView test. Only built static assets and (optionally) the
// official JS SDK may go over the network. Every endpoint uses local SQLite.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setup } from '../tgcloud/tests/fixtures/sqlite.js';
import { dispatch } from '../tgcloud/tgcloud/lib/dispatch.js';

const url = new URL(process.env.AURA_WEB_URL || 'http://127.0.0.1:4179/');
const sdk = 'https://telegram.org/js/telegram-web-app.js?65';
const realSDK = process.env.AURA_REAL_SDK === '1';
const shots = process.env.AURA_SCREENSHOT_DIR;
const size = Number(process.env.AURA_WIDTH || 320);
const height = Number(process.env.AURA_HEIGHT || 844);
const colorScheme = process.env.AURA_DARK === '1' ? 'dark' : 'light';
const browser = await chromium.launch({
  ...(process.env.AURA_CHROMIUM ? {executablePath:process.env.AURA_CHROMIUM} : {}),
  headless:true, chromiumSandbox:true,
});
const { sqlite, db, tasks, queue } = setup();
const requests = [], errors = [];
let loseNext = 'addGoal';
const launch = async (id, reject = false) => {
  const page = await browser.newPage({ viewport:{ width:size, height }, colorScheme, locale:'ru-RU', hasTouch:true });
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.name));
  const synthetic = id ? 'query_id=simulated-' + id : '';
  await page.route('**/*', async route => {
    const req = route.request(), location = new URL(req.url());
    if (location.href === sdk) {
      if (realSDK) return route.continue();
      return route.fulfill({ contentType:'application/javascript', body:`
        window.Telegram={WebApp:{ready(){},expand(){},initData:${JSON.stringify(synthetic)},
          Serverless:{call(name,input,reply){
            fetch('/api/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})
              .then(r=>r.json()).then(data=>data.ok?reply(null,data.result):reply({status:data.error_code,parameters:data.parameters},null))
              .catch(()=>reply({status:0},null));
          }}}};` });
    }
    if (location.origin === url.origin && req.method() === 'GET' &&
        (location.pathname === '/' || location.pathname.startsWith('/assets/') || location.pathname.startsWith('/fonts/'))) return route.continue();
    if (location.origin !== url.origin || req.method() !== 'POST' || !location.pathname.startsWith('/api/')) {
      errors.push('unexpected network request');
      return route.abort();
    }
    if (!id || (realSDK && req.headers().authorization !== 'TMA ' + Buffer.from(synthetic).toString('base64'))) {
      errors.push('missing SDK context');
      return route.abort();
    }
    const name = location.pathname.slice(5);
    const input = req.postDataJSON();
    requests.push({id,name,key:input.key});
    if (reject) return route.fulfill({ status:401, json:{ok:false,error_code:401} });
    try {
      const result = await dispatch(name,input,{initData:{user:{id}}},db,tasks);
      if (name===loseNext) { loseNext=''; return route.abort(); }
      return route.fulfill({ json:{ok:true,result} });
    } catch (e) {
      return route.fulfill({status:400,json:{ok:false,error_code:400,parameters:{code:e.code}}});
    }
  });
  const params = new URLSearchParams({ tgWebAppPlatform:'android', tgWebAppVersion:'10.0', tgWebAppData:synthetic,
    tgWebAppThemeParams: JSON.stringify({bg_color:colorScheme==='dark'?'#100a19':'#ffffff'}) });
  await page.goto(url.href+(id?'#'+params:''));
  return page;
};
const click = (p,name) => p.getByRole('button',{name,exact:typeof name==='string'}).click();
const see = (p,text) => p.getByText(text,{exact:true}).first().waitFor();
const fits = async (p,stage) => assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,stage);
const shot = async (p,name) => {
  await p.evaluate(()=>document.fonts.ready);
  const fonts=await p.evaluate(()=>Array.from(document.fonts).filter(f=>f.status==='loaded'&&f.family.includes('intData Display')).length);
  assert.ok(fonts>=2,'intData fonts applied');
  if (await p.locator('.bottom-nav').count()) {
    assert.ok(await p.evaluate(()=>document.querySelector('.pane').getBoundingClientRect().bottom<=document.querySelector('.bottom-nav').getBoundingClientRect().top),'separate navigation');
  }
  if (shots) await p.screenshot({animations:'disabled',path:join(shots,size+'-'+height+'-'+colorScheme+'-'+name+'.png')});
  await fits(p,name);
};
try {
  let page=await launch();
  await see(page,'В СВОЁМ РИТМЕ');
  assert.equal(requests.length,0);
  assert.equal(await page.getByRole('button').count(),0);
  assert.equal(await page.getByRole('link',{name:'intdata.pro'}).getAttribute('href'),'https://intdata.pro/');
  await shot(page,'outside');
  await page.close();
  page=await launch(101,true);
  await see(page,'Открой Aura заново из чата с ботом.');
  assert.equal(requests.length,1);
  assert.equal(await page.locator('.bottom-nav').count(),0);
  await page.close();

  page=await launch(101);
  await see(page,'Сегодня.');
  await see(page,'Вход через Telegram');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),colorScheme);
  await shot(page,'today');
  await click(page,'Цели');
  await page.getByLabel('Что тебе важно?').fill('Прочитать рассказ');
  await click(page,'Создать цель');
  await see(page,'Нет ответа от Telegram. Проверь связь и повтори запрос.');
  await click(page,'Создать цель');
  await see(page,'Цель создана.');
  const twice=requests.filter(r=>r.name==='addGoal');
  assert.equal(twice.length,2);
  assert.ok(twice[0].key && twice[0].key===twice[1].key);
  assert.equal(await page.locator('.goal-card').count(),1);
  await shot(page,'goals');
  await click(page,'К шагу на сегодня');
  await page.getByRole('button',{name:'Тяжело'}).focus();
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(()=>document.activeElement?.textContent?.includes('Тревожно')));
  await click(page,'Ровно');
  await see(page,'Отметка сохранена.');
  assert.equal(await page.getByRole('button',{name:'Ровно'}).getAttribute('aria-pressed'),'true');
  // The first choice committed, but the client never saw its reply. Make
  // another choice, then intentionally return to the first one.
  loseNext='checkin';
  await click(page,'Хорошо');
  await see(page,'Нет ответа от Telegram. Проверь связь и повтори запрос.');
  assert.equal(await page.locator('.mood-picker [aria-pressed=true]').count(),0);
  for (const mood of ['Тяжело','Хорошо','Ровно']) {
    await click(page,mood);
    await see(page,'Отметка сохранена.');
    assert.equal(await page.getByRole('button',{name:mood}).getAttribute('aria-pressed'),'true');
  }
  const moodKeys=requests.filter(r=>r.name==='checkin').map(r=>r.key);
  assert.equal(new Set(moodKeys).size,5);
  await click(page,'Энергия и заметка');
  await click(page,'Мало');
  await shot(page,'checkin');
  await page.locator('#note').fill('Пример заметки');
  await click(page,'Сохранить отметку');
  await see(page,'Отметка сохранена.');
  await see(page,'3 мин');
  await shot(page,'suggestion');
  await click(page,'Выбрать шаг');
  await see(page,'Шаг выбран.');
  await shot(page,'pending');
  await click(page,'Напомнить через 3 мин');
  await see(page,'Бот напомнит один раз в Telegram.');
  assert.equal(queue.length,1);
  await click(page,/Отменить напоминание/);
  await see(page,'Напоминание отменено.');
  await page.close();

  const other=await launch(102);
  await see(other,'Сегодня.');
  await see(other,'Как ты сегодня?');
  await see(other,'5 мин');
  assert.ok(!(await other.locator('body').innerText()).includes('Прочитать рассказ'));
  await click(other,'Неделя');
  await see(other,'0 / 7');
  assert.equal(await other.getByText('Нет записей').count(),7);
  await other.close();

  page=await launch(101);
  await see(page,'✓ Сохранено');
  await see(page,'В процессе');
  await click(page,/Энергия · мало/);
  assert.equal(await page.locator('#note').inputValue(),'Пример заметки');
  await click(page,'Отмена');
  await click(page,'Готово');
  await see(page,'Шаг выполнен.');
  await click(page,'Свой шаг');
  await page.locator('#step').fill('Открыть книгу');
  await page.locator('#minutes').fill('7');
  await click(page,'Выбрать свой шаг');
  await see(page,'7 мин');
  await click(page,'Пропустить шаг');
  await see(page,'Шаг пропущен.');
  await click(page,'Неделя');
  await see(page,'Готово: 1');
  await see(page,'Пропущено: 1');
  assert.equal(await page.locator('.day-row').count(),7);
  assert.equal(await page.getByText('Нет записей').count(),6);
  await shot(page,'week');
  await page.evaluate(()=>document.documentElement.style.fontSize='32px');
  await fits(page,'week 200% zoom');
  await click(page,'Сегодня');
  await fits(page,'today 200% zoom');
  await page.evaluate(()=>document.documentElement.style.fontSize='');
  await click(page,'Об Aura и моих записях');
  assert.equal(await page.getByRole('link',{name:'intdata.pro'}).getAttribute('href'),'https://intdata.pro/');
  await shot(page,'privacy');
  await click(page,'Удалить мои записи');
  await click(page,'Отмена');
  assert.ok(sqlite.prepare('SELECT COUNT(*) AS n FROM aura_events').get().n>0);
  await click(page,'Удалить мои записи');
  await click(page,'Да, удалить навсегда');
  await see(page,'Как ты сегодня?');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM aura_events').get().n,0);
  assert.deepEqual(errors,[]);
  console.log('PASS',size,'px',realSDK?'official SDK':'SDK fixture','isolated SQLite, 401, lost response + retry, goals, check-in, steps, reminders, relaunch, owner switch, week, 200% text, erasure.');
} finally {
  await browser.close();
  sqlite.close();
}

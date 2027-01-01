import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

const start = new URL(process.env.AURA_WEB_URL || 'http://127.0.0.1:4179/');
const browser = await chromium.launch({executablePath:process.env.AURA_CHROMIUM,headless:true,chromiumSandbox:true});
try {
  for (const width of [320,390,768]) {
    const page = await browser.newPage({viewport:{width,height:844},hasTouch:true});
    const rejected = [], errors = [];
    page.on('pageerror', err => errors.push(err.name));
    await page.route('**/*', route => {
      const request=route.request(), url=new URL(request.url());
      if(url.href==='https://telegram.org/js/telegram-web-app.js'){
        return route.fulfill({contentType:'application/javascript',body:
          'window.Telegram={WebApp:{ready(){window.didReady=true},expand(){window.didExpand=true},get initData(){throw Error("Unexpected identity access")}}}'});
      }
      if (request.method()==='GET' && url.origin===start.origin && (url.pathname==='/' || url.pathname.startsWith('/assets/'))) return route.continue();
      rejected.push(request.resourceType());
      return route.abort();
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const check=async label=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label);
      if(width===390 && (label==='today'||label==='suggestion')){
        const action=await page.getByRole('button',{name:'Выбрать этот шаг'}).boundingBox();
        const navigation=await page.getByRole('navigation').boundingBox();
        assert.ok(action.y+action.height<=navigation.y,label+' action must be above the navigation');
      }
      if(width===390 && process.env.AURA_SCREENSHOT_DIR)
        await page.screenshot({path:join(process.env.AURA_SCREENSHOT_DIR,label+'.png')});
    };
    await page.goto(start.href);
    await page.getByText('Без входа.',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>window.didReady&&window.didExpand));
    assert.equal(await page.getByText(/Вымышленные данные/).count(),0);
    await check('today');
    await click('Цели');
    await page.getByLabel('Что тебе важно?').fill('Прочитать рассказ');
    await click('Создать цель');
    await page.getByRole('heading',{name:'Прочитать рассказ'}).waitFor();
    await click('Сегодня');
    await click('Отметить состояние');
    await page.getByRole('button',{name:/Ровно/}).click();
    await check('checkin');
    await click('Дальше');
    await page.getByRole('button',{name:/Мало/}).click();
    await click('Завершить и сохранить');
    await page.getByText('3 мин',{exact:true}).waitFor();
    await page.getByRole('heading',{name:/Прочитать рассказ/}).waitFor();
    await check('suggestion');
    await click('Выбрать этот шаг');
    await click('Выполнено');
    await click('Неделя');
    await page.getByText('Готово: 1').waitFor();
    assert.equal(await page.getByText('Нет записей').count(),6);
    await check('week');
    page.once('dialog',dialog=>dialog.accept());
    await click('Очистить сеанс');
    await click('Цели');
    assert.equal(await page.getByText('Прочитать рассказ').count(),0);
    await page.getByLabel('Что тебе важно?').fill('А'.repeat(120));
    await click('Создать цель');
    await page.getByRole('heading',{name:'А'.repeat(120)}).waitFor();
    await check('long-goal');
    await page.reload();
    await click('Цели');
    assert.equal(await page.getByText('А'.repeat(120)).count(),0);
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
    assert.deepEqual(rejected,[]);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS guest UI',width,'px, no identity, requests, stored records or overflow');
  }
} finally { await browser.close(); }

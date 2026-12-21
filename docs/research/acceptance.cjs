const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('fs');
const users=['GUEST','RESEARCHER'].map(role=>({
 username:process.env[role+'_LOGIN'],credentials:[{value:process.env[role+'_PASSWORD']}],
 realmRoles:role==='GUEST'?[]:['researcher']
}));
const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'hr-e2e-'))+'/'; console.log(dir);
fs.mkdirSync(dir,{recursive:true});
(async()=>{
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});
try {
for(const user of users){
const page=await browser.newPage({viewport:{width:user.realmRoles?.includes('researcher')?1920:1366,height:user.realmRoles?.includes('researcher')?1080:768},deviceScaleFactor:1,locale:'ru-RU'});
page.setDefaultTimeout(20000);
const btn=name=>page.getByRole('button',{name,exact:true});
page.on('pageerror',e=>console.log(e.message.slice(0,200)));
page.on('response',r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)});
const shot=async n=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:dir+n+'.png'});console.log(n)};
await page.goto('http://127.0.0.1:5173/recruitment');
await btn('Войти через Keycloak').click();
await page.locator('#username').waitFor();
assert.equal(new URL(page.url()).origin,'http://127.0.0.1:18092');
await page.fill('#username',user.username);await page.fill('#password',user.credentials[0].value);await page.click('#kc-login');
await btn('Вокруг вакансии').waitFor();
assert.equal(await btn('Экспериментальные данные').count(),0);
console.log(user.username,await page.locator('#profile-role').innerText());
const width=page.viewportSize().width;
const snap=async n=>{
 await page.evaluate(()=>document.fonts.ready);
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
 assert(overflow<=1,'overflow '+overflow);
 await shot(width+'-'+n)
};
await btn('Вокруг вакансии').click();
await page.getByRole('button',{name:/Инженер-конструктор радиоэлектронных средств · Учебная/}).first().click();
await snap('01-vacancy');
const search=page.getByLabel('Поиск в результатах');
await search.fill('Профиль 0');
await page.getByLabel('Порядок результатов').selectOption('name');
const card=page.locator('.match-result').filter({hasText:'Профиль 02'});
await card.scrollIntoViewIfNeeded();
await card.getByText(/Покрытие/).first().waitFor();
await card.evaluate(e=>e.scrollIntoView({block:'center'}));
await snap('02-list');
await card.getByText('Обоснование').click();
await page.locator('.activity-graph').waitFor();
await snap('03-graph');
await btn('Анализ с базой знаний').click();
const src=page.getByRole('button',{name:/Источник .*для/}).first();
await src.waitFor({timeout:100000});
await src.click();
await page.locator('.activity-detail').scrollIntoViewIfNeeded();
await snap('04-source');
await btn('Таблица оснований').click();
await page.locator('.evidence-table summary').first().click();
await snap('05-table');
await btn('Сформировать опросник').click();
await page.locator('.match-questions textarea').fill('Самостоятельно проектировал принципиальные схемы. Трассировал печатные платы в KiCad.');
await snap('06-survey');
await btn('Уточнить результат').click();
const after=page.getByText(/До уточнения/);
await after.waitFor({timeout:60000});console.log(await after.innerText());
await after.scrollIntoViewIfNeeded();
await snap('07-after');
const [pdf]=await Promise.all([page.waitForEvent('download'),btn('Скачать протокол').click()]);
assert(!await pdf.failure());await pdf.saveAs(dir+'pair-'+width+'.pdf');
await btn('К результатам подбора').click();
assert.equal(await search.inputValue(),'Профиль 0');
assert.equal(await page.getByLabel('Порядок результатов').inputValue(),'name');
await search.fill('');
await btn('Вокруг кандидата').click();
await page.getByRole('button',{name:/Профиль 02/}).first().click();
const other=page.locator('.match-result').filter({hasText:'Инженер-конструктор радиоэлектронных средств · Учебная'});
await other.evaluate(e=>e.scrollIntoView({block:'center'}));
await other.getByText(/Покрытие/).first().waitFor();
await snap('08-reverse');
await other.getByText('Обоснование').click();
await page.locator('.activity-graph').waitFor();
await btn('К результатам подбора').click();
if(!user.realmRoles?.includes('researcher')){
 assert.equal(await btn('Исследования').count(),0);await page.close();continue
}
await btn('Исследования').click();
await btn('Эксперименты').click();
await page.getByText(/История запусков/).click();
await page.locator('.lab-doc').filter({hasText:'M5-Check'}).first().click();
await page.locator('.lab-stats').waitFor();
await snap('09-metrics');
await btn('V7 R13').click();
await page.locator('.activity-graph').waitFor();
await snap('10-example');
await btn('Протоколы').click();
await snap('11-export');
for(const ext of ['PDF','JSON','CSV']){
 const [file]=await Promise.all([page.waitForEvent('download'),btn('Скачать '+ext).click()]);
 assert(!await file.failure());
 console.log(file.suggestedFilename())
}
await btn('Эксперименты').click();
await btn('Запустить исследование').click();
await page.locator('.lab-stats').waitFor();
console.log('job OK');

}
}finally{await browser.close()}})().catch(e=>{console.error(e.message.slice(0,300));process.exitCode=1})

from playwright.sync_api import sync_playwright
from pathlib import Path
import os, shutil, tempfile
url='http://127.0.0.1:'+str(int(os.getenv('PORT','8049'))) + '/'
shots=Path(os.environ.get('SHOTS',tempfile.gettempdir()))
shots.mkdir(parents=True,exist_ok=True)
errors=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
    ctx=browser.new_context()
    p=ctx.new_page()
    p.on('pageerror',lambda e: errors.append(str(e)))
    p.set_default_timeout(2200)
    p.goto(url)
    p.wait_for_selector('.row')
    for w in [1440,1024,768,390,320]:
        p.set_viewport_size({'width':w,'height':900})
        p.screenshot(path=shots/f'web{w}.png')
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'),w
    assert not errors,errors
    click=p.click
    def role(uid):
        click('#profile')
        click('[data-uid='+uid+']')
    def item(num):
        p.locator('.row').filter(has_text=num).first.click()
    def act(a):
        click('[data-action='+a+']')
    def submit():
        click('footer .primary')
    def create(num):
        click('#create')
        p.fill('[name=number]',num)
        p.fill('textarea','<img src=x onerror=alert()>')
        submit()
        assert p.locator('dialog').is_hidden()
    for w in [390,1440]:
        p.set_viewport_size({'width':w,'height':845})
        click('[data-page=flag]')
        item('018475')
        act('resolve')
        click('[data-page=list]')
        assert '018475' in p.locator('.row').nth(2).inner_text()
        role('helper')
        item('018471')
        act('dispute')
        role('lead')
        click('[data-page=flag]')
        item('018475')
        act('other')
        role('m1')
        assert p.locator('.row').count()==2
        create('0007')
        item('0007')
        assert p.locator('dialog img').count()==0
        p.keyboard.press('Escape')
        p.wait_for_selector('dialog',state='hidden')
        assert p.evaluate("document.activeElement.matches('.row')")
        role('helper')
        item('0007')
        act('take')
        item('0007')
        act('ask')
        p.fill('textarea','Вопрос')
        submit()
        role('m1')
        click('[data-page=chat]')
        item('0007')
        act('answer')
        p.fill('textarea','Ответ')
        submit()
        role('helper')
        click('[data-filter=active]')
        item('0007')
        act('finish')
        p.reload()
        click('[data-page=archive]')
        item('0007')
        assert 'Ответ' in p.inner_text('dialog')
        click('[data-close]')
        p.fill('#search','no result')
        assert p.is_visible('.empty')
        click('[data-clear]')
        assert p.locator('.row').count()==10
        click('[data-metric=late]')
        assert p.locator('.row').count()==2
        twin=ctx.new_page()
        twin.goto(url)
        twin.wait_for_selector('.row')
        create('0008')
        twin.wait_for_selector('.row:has-text("0008")')
        twin.close()
        item('0008')
        act('cancel')
        submit()
        click('#demo')
        click('#reset')
        submit()
        assert p.locator('.row').count()==10
    p.set_viewport_size({'width':320,'height':650})
    for uid in ['m1','m2','m3','m4','helper','lead']:
        role(uid)
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    create('7'*40)
    for w in [320,390,768,1440]:
        p.set_viewport_size({'width':w,'height':650})
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
        item('7'*40)
        assert p.evaluate('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth')
        click('[data-close]')
    p.route('https://telegram.org/**',lambda r:r.fulfill(content_type='application/javascript',body="""window.Telegram={WebApp:{
        colorScheme:'dark', viewportHeight:580,
        ready(){window.ready=true},expand(){window.expanded=true},
        BackButton:{show(){window.shown=true},hide(){window.shown=false},onClick(fn){window.back=fn}}
    }}"""))
    p.set_viewport_size({'width':320,'height':650})
    p.goto(url+'#tgWebAppVersion=8.0')
    p.reload()
    p.wait_for_selector('html[data-theme="dark"]', state='attached')
    assert p.evaluate('window.ready && window.expanded')
    click('#create')
    assert p.evaluate("window.shown&&document.documentElement.dataset.theme==='dark'")
    p.evaluate('window.back()')
    p.wait_for_selector('dialog',state='hidden')
    assert not p.evaluate('window.shown')
    p.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw Error('disabled')}})")
    p.reload()
    create('0009')
    assert not errors,errors
    print('UI OK')

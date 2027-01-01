"""Optional end-to-end checks. Run with Python Playwright after building."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

url = (Path(__file__).resolve().parents[1] / 'dist/index.html').as_uri()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None)
    page = browser.new_page(viewport=dict(width=1280, height=820), has_touch=True)
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('request', lambda r: errors.append(r.url) if r.url.startswith('http') else None)
    page.set_default_timeout(3000)
    page.context.set_offline(True)
    page.goto(url)
    find = page.locator
    panel = find('.cp:not(.cp-floating)')
    hexfield = panel.locator('[aria-label=HEX]')
    alpha = panel.locator('[type=number]')
    row = find('.bands button').first
    confirm = panel.locator('.cp-actions button').last
    cancel = panel.locator('.cp-actions button').first
    original = hexfield.input_value()
    hexfield.fill('abx')
    assert confirm.is_disabled()
    hexfield.fill('#0fc')
    assert '#00FFCC' in row.inner_text()
    alpha.fill('101')
    assert confirm.is_disabled()
    alpha.fill('0')
    assert '0%' in row.inner_text()
    cancel.click()
    assert hexfield.input_value() == original and alpha.input_value() == '75'
    print('OK validation and cancel')
    rect = panel.locator('.cp-sv').bounding_box()
    page.mouse.move(rect['x']+30, rect['y']+40)
    page.mouse.down()
    page.mouse.move(rect['x']-25, rect['y']-25, steps=4)
    page.mouse.up()
    assert hexfield.input_value() == '#FFFFFF'
    page.keyboard.press('ArrowDown')
    assert hexfield.input_value() != '#FFFFFF'
    panel.locator('.cp-hue').press('Home')
    panel.locator('.cp-opacity input').press('End')
    assert alpha.input_value() == '100'
    panel.locator('.cp-reset').click()
    assert hexfield.input_value() == original
    print('OK pointer capture, keyboard and reset')
    panel.locator('.cp-presets button').first.click()
    alpha.fill('42.5')
    confirm.click()
    find('.bands button').nth(1).click()
    assert alpha.input_value() == '65'
    row.click()
    assert hexfield.input_value() == '#EF4444' and alpha.input_value() == '42.5'
    print('OK independent models, palette, commit')
    trigger = find('.cp-trigger')
    dialog = find('.cp-floating')
    trigger.click()
    dialog.locator('[aria-label=HEX]').fill('ABCDEF')
    page.keyboard.press('Escape')
    assert dialog.count() == 0
    trigger.click()
    assert dialog.locator('[aria-label=HEX]').input_value() == '#FFFFFF'
    dialog.locator('[aria-label=HEX]').fill('abcdef')
    dialog.locator('.cp-actions button').last.click()
    trigger.click()
    assert dialog.locator('[aria-label=HEX]').input_value() == '#ABCDEF'
    find('.icon').click()
    assert dialog.count() == 0 and panel.get_attribute('data-theme') == 'dark'
    print('OK popover, outside click, Escape, dark mode')
    for width,height in [(320,568),(390,844),(768,640),(1280,720)]:
        page.set_viewport_size(dict(width=width,height=height))
        panel.locator('.cp-sv').tap(position=dict(x=10,y=10))
        assert hexfield.input_value() != '#EF4444'
        cancel.tap()
        trigger.tap()
        dialog.wait_for()
        r = dialog.bounding_box()
        assert r['x'] >= 0 and r['y'] >= 0 and r['x']+r['width'] <= width+.1 and r['y']+r['height'] <= height+.1, r
        assert page.evaluate('document.body.scrollWidth <= innerWidth')
        page.keyboard.press('Escape')
    assert not errors, errors
    print('OK touch and layout at 320, 390, 768, 1280 px. No network or runtime errors.')
    browser.close()

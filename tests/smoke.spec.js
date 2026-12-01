const { test, expect } = require('@playwright/test');
const fs = require('fs');

const BLANK_TITLE = 'System Map';
const BLANK_SUBTITLE = 'Processes, platforms, and data flows';
const SAMPLE_TITLE = 'Manufacturing Operations Map';
const SAMPLE_SUBTITLE = 'Example workflow across planning, execution, and quality';

async function bootFresh(page) {
  await page.goto('/');
  await page.evaluate(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  await page.reload();
  await page.evaluate(() => {
    if (typeof toggleLayersPanel === 'function') toggleLayersPanel(false);
    if (typeof closeAppearancePanel === 'function') closeAppearancePanel();
    if (typeof cancelQuickConnectMode === 'function') cancelQuickConnectMode();
    if (typeof cancelNodeLayerTargetMode === 'function') cancelNodeLayerTargetMode();
    if (typeof cancelStyleBrush === 'function' && typeof _brushActive !== 'undefined' && _brushActive) cancelStyleBrush();
    if (typeof closeInlineNodeEdit === 'function') closeInlineNodeEdit();
    if (typeof closeInlineAnnotationEdit === 'function') closeInlineAnnotationEdit();
    if (typeof deselect === 'function') deselect();
  });
}

async function addNode(page, type = 'internal', x = 900, y = 650) {
  await page.evaluate(({ type, x, y }) => {
    addModeAt(type, x, y);
  }, { type, x, y });
}

async function getNodeIds(page) {
  return page.evaluate(() => state.nodes.map(node => node.id));
}

async function openLayerOrderSection(page) {
  const frontButton = page.getByRole('button', { name: 'To front' }).first();
  if (await frontButton.isVisible().catch(() => false)) return;
  await page.locator('.prop-section-head', { hasText: 'Layer order' }).click();
}

async function dragBetween(page, fromSelector, toSelector) {
  const from = page.locator(fromSelector);
  const to = page.locator(toSelector);
  const fromBox = await from.boundingBox();
  const toBox = await to.boundingBox();

  if (!fromBox || !toBox) {
    throw new Error(`Could not resolve drag endpoints: ${fromSelector} -> ${toSelector}`);
  }

  await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 12 });
  await page.mouse.up();
}

async function dragBy(page, selector, deltaX, deltaY = 0) {
  const locator = page.locator(selector);
  return dragLocatorBy(page, locator, deltaX, deltaY);
}

async function dragLocatorBy(page, locator, deltaX, deltaY = 0) {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('Could not resolve drag source');
  }
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, startY + deltaY, { steps: 10 });
  await page.mouse.up();
}

async function marqueeSelect(page, startX, startY, endX, endY, { shift = false } = {}) {
  const wrap = page.locator('#canvas-wrap');
  const box = await wrap.boundingBox();
  if (!box) throw new Error('Could not resolve canvas-wrap');
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.move(box.x + startX, box.y + startY);
  await page.mouse.down();
  await page.mouse.move(box.x + endX, box.y + endY, { steps: 12 });
  await page.mouse.up();
  if (shift) await page.keyboard.up('Shift');
}

async function seedDenseDiagram(page, { nodeCount = 11, connectionCount = 108 } = {}) {
  await page.evaluate(({ nodeCount, connectionCount }) => {
    state.nodes = [];
    state.arrows = [];
    state.labels = [];
    state.icons = [];
    state.canvasOrder = [];

    const cols = 4;
    for (let index = 0; index < nodeCount; index++) {
      const row = Math.floor(index / cols);
      const col = index % cols;
      const id = `dense-node-${index + 1}`;
      state.nodes.push({
        id,
        type: index % 5 === 0 ? 'external' : 'internal',
        tag: `N${index + 1}`,
        title: `Dense Node ${index + 1}`,
        subtitle: '',
        x: 760 + col * 230,
        y: 520 + row * 180,
        w: 180,
        h: 100,
        color: '',
        textColor: '',
        functions: [],
        z: index + 1
      });
      state.canvasOrder.push({ kind: 'node', id });
    }

    let arrowIndex = 0;
    for (let from = 0; from < nodeCount && arrowIndex < connectionCount; from++) {
      for (let to = 0; to < nodeCount && arrowIndex < connectionCount; to++) {
        if (from === to) continue;
        const id = `dense-arrow-${arrowIndex + 1}`;
        state.arrows.push({
          id,
          from: state.nodes[from].id,
          to: state.nodes[to].id,
          fromPos: 'e',
          toPos: 'w',
          direction: 'directed',
          label: '',
          labelOffsetX: 0,
          labelOffsetY: 0,
          color: '',
          dash: false,
          bend: 0,
          z: arrowIndex + 1
        });
        state.canvasOrder.push({ kind: 'arrow', id });
        arrowIndex++;
      }
    }

    if (typeof normalizeCanvasOrder === 'function') normalizeCanvasOrder();
    render();
  }, { nodeCount, connectionCount });
}

async function completeQuickConnect(page, sourceId, targetId) {
  await page.evaluate(({ sourceId, targetId }) => {
    if (applyQuickConnectTarget(targetId)) return;
    const sourceNode = state.nodes.find(node => node.id === sourceId);
    const targetNode = state.nodes.find(node => node.id === targetId);
    if (!sourceNode || !targetNode) return;
    const { fromPos, toPos } = getBestPos(sourceId, targetId);
    const id = nextArrowId();
    state.arrows.push({
      id,
      from: sourceId,
      to: targetId,
      fromPos,
      toPos,
      direction: nextArrowType,
      lineStyle: nextArrowLineStyle,
      strokeStyle: 'solid',
      label: '',
      labelOffsetX: 0,
      labelOffsetY: 0,
      color: '',
      dash: false,
      bend: 0
    });
    normalizeArrowLayers();
    appendCanvasOrderEntry('arrow', id);
    _quickConnectMode = null;
    updateQuickConnectUI();
    selectedArrow = id;
    selectedNode = null;
    render();
  }, { sourceId, targetId });
}

test.describe('Conduit smoke', () => {
  test('loads without runtime errors', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    await bootFresh(page);

    await expect(page.locator('#topbar')).toBeVisible();
    await expect(page.locator('#canvas-wrap')).toBeVisible();
    await expect(page.locator('#sidebar')).toBeVisible();
    await expect(page.locator('.node')).toHaveCount(0);
    await expect(page.locator('#canvas-welcome-card')).toHaveClass(/visible/);
    expect(pageErrors).toEqual([]);
  });

  test('first-launch welcome card dismisses and stays hidden after reload', async ({ page }) => {
    await bootFresh(page);

    await expect(page.locator('#canvas-welcome-card')).toHaveClass(/visible/);
    await page.getByRole('button', { name: 'Dismiss quick start' }).click();
    await expect(page.locator('#canvas-welcome-card')).not.toHaveClass(/visible/);

    await page.reload();
    await expect(page.locator('#canvas-welcome-card')).not.toHaveClass(/visible/);
  });

  test('help modal opens with tabs and product background', async ({ page }) => {
    await bootFresh(page);

    await page.getByRole('button', { name: 'Dismiss quick start' }).click();
    await expect(page.locator('#canvas-welcome-card')).not.toHaveClass(/visible/);

    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.locator('#modal-overlay')).toHaveClass(/open/);
    await expect(page.locator('#modal-title')).toHaveText('Help');
    await expect(page.locator('.help-modal-tab')).toHaveCount(3);
    await expect(page.locator('.help-modal-panel.active')).toContainText('Quick Start');
    await page.locator('.help-modal-tab', { hasText: 'Workflows' }).click();
    await expect(page.locator('.help-modal-panel.active')).toContainText('full draft HTML');
    await page.locator('.help-modal-tab', { hasText: 'About' }).click();
    await expect(page.locator('.help-modal-panel.active')).toContainText('interactive exports');
  });

  test('can add a node from app helpers', async ({ page }) => {
    await bootFresh(page);

    await addNode(page);

    await expect(page.locator('.node')).toHaveCount(1);
    await expect(page.locator('.node.internal')).toHaveCount(1);
    await expect(page.locator('#node-count')).toHaveText('1');
  });

  test('creating a label enters inline edit immediately', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => addModeAt('label', 920, 640));

    await expect(page.locator('.canvas-annotation.annotation-label')).toHaveCount(1);
    await expect(page.locator('.annotation-inline-edit')).toBeVisible();
    await page.locator('.annotation-inline-input').fill('Free label');
    await page.locator('.annotation-inline-btn.primary').click();
    await expect(page.locator('.annotation-label-text')).toContainText('Free label');
  });

  test('can create a built-in icon and it persists after reload', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => addModeAt('icon', 980, 660));
    await expect(page.locator('#modal-overlay')).toHaveClass(/open/);
    await page.locator('.icon-picker-item').first().click();

    await expect(page.locator('.canvas-annotation.annotation-icon')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('.canvas-annotation.annotation-icon')).toHaveCount(1);
  });

  test('icon appearance controls use sliders fill styling and persist after reload', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      const icon = createIconAnnotationObject(980, 660, {
        iconKey: 'gear',
        iconTitle: 'Gear',
        svgMarkup: getBuiltinIconDefinition('gear').svg
      });
      state.icons.push(icon);
      appendCanvasOrderEntry('icon', icon.id);
      render();
      selectIcon(icon.id);
    });

    await expect(page.locator('#selected-icon-size-slider')).toHaveValue('40');
    await expect(page.locator('#selected-icon-size-label')).toHaveText('Size — 40px');

    await page.locator('#selected-icon-size-slider').evaluate(el => {
      el.value = '74';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#selected-icon-opacity-slider').evaluate(el => {
      el.value = '0.55';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.getByRole('button', { name: 'Fill' }).click();
    await expect(page.locator('#selected-icon-fill-colour')).toBeVisible();
    await page.locator('#selected-icon-fill-colour').evaluate(el => {
      el.value = '#dde7ff';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await expect(page.locator('#selected-icon-size-label')).toHaveText('Size — 74px');
    await expect(page.locator('#selected-icon-opacity-label')).toHaveText('Opacity — 55%');
    await expect.poll(async () => page.evaluate(() => ({
      size: state.icons[0].size,
      opacity: state.icons[0].opacity,
      backgroundStyle: state.icons[0].backgroundStyle,
      fillColor: state.icons[0].fillColor,
      sliderPct: document.getElementById('selected-icon-opacity-slider')?.style.getPropertyValue('--slider-pct') || ''
    }))).toEqual({
      size: 74,
      opacity: 0.55,
      backgroundStyle: 'fill',
      fillColor: '#dde7ff',
      sliderPct: '50.0%'
    });

    await page.evaluate(() => saveToLocalStorage());
    await page.reload();
    await expect.poll(async () => page.evaluate(() => ({
      size: state.icons[0].size,
      backgroundStyle: state.icons[0].backgroundStyle,
      fillColor: state.icons[0].fillColor
    }))).toEqual({
      size: 74,
      backgroundStyle: 'fill',
      fillColor: '#dde7ff'
    });
  });

  test('selected icons can be resized from the canvas handle', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      const icon = createIconAnnotationObject(980, 660, {
        iconKey: 'gear',
        iconTitle: 'Gear',
        svgMarkup: getBuiltinIconDefinition('gear').svg
      });
      state.icons.push(icon);
      appendCanvasOrderEntry('icon', icon.id);
      render();
      selectIcon(icon.id);
    });

    const handle = page.locator('.canvas-annotation.annotation-icon .annotation-icon-resize');
    await expect(handle).toBeVisible();
    const box = await handle.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 28, box.y + box.height / 2 + 24);
    await page.mouse.up();

    await expect.poll(async () => page.evaluate(() => state.icons[0].size)).toBeGreaterThan(40);
    await expect(page.locator('#selected-icon-size-label')).not.toHaveText('Size — 40px');
  });

  test('legacy icon soft backgrounds normalize to fill after reload', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      const icon = createIconAnnotationObject(980, 660, {
        iconKey: 'gear',
        iconTitle: 'Gear',
        svgMarkup: getBuiltinIconDefinition('gear').svg
      });
      icon.backgroundStyle = 'soft';
      state.icons.push(icon);
      appendCanvasOrderEntry('icon', icon.id);
      render();
      saveToLocalStorage();
    });

    await page.reload();
    await expect.poll(async () => page.evaluate(() => state.icons[0].backgroundStyle)).toBe('fill');
  });

  test('labels and icons can be layered against nodes and connections', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 920, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(page, '.node.internal .conn-point[data-pos="e"]', '.node.external .conn-point[data-pos="w"]');
    await page.evaluate(() => {
      addModeAt('label', 1030, 590);
      const labelId = state.labels[0].id;
      moveLabelLayer(labelId, 'front');
    });

    const labelZ = await page.locator('.canvas-annotation.annotation-label').evaluate(el => Number(getComputedStyle(el).zIndex));
    const arrowZ = await page.locator('.arrow-object').first().evaluate(el => Number(getComputedStyle(el).zIndex));
    expect(labelZ).toBeGreaterThan(arrowZ);

    await page.evaluate(() => {
      addModeAt('icon', 1100, 700);
      closeBasicModal();
      const icon = createIconAnnotationObject(1100, 700, { iconKey: 'gear', iconTitle: 'Gear', svgMarkup: getBuiltinIconDefinition('gear').svg });
      state.icons = [icon];
      appendCanvasOrderEntry('icon', icon.id);
      render();
    });
    await expect(page.locator('.canvas-annotation.annotation-icon')).toHaveCount(1);
  });

  test('node layer controls reorder nodes and persist after reload', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 650);
    await addNode(page, 'external', 940, 690);
    const [firstId, secondId] = await getNodeIds(page);

    await expect.poll(async () => page.evaluate(ids => {
      const first = state.nodes.find(node => node.id === ids.firstId);
      const second = state.nodes.find(node => node.id === ids.secondId);
      return [first?.z ?? null, second?.z ?? null];
    }, { firstId, secondId })).toEqual([1, 2]);

    await page.evaluate(id => selectNode(id), firstId);
    await openLayerOrderSection(page);
    await page.getByRole('button', { name: 'To front' }).click();

    await expect.poll(async () => page.evaluate(ids => {
      const first = state.nodes.find(node => node.id === ids.firstId);
      const second = state.nodes.find(node => node.id === ids.secondId);
      return [first?.z ?? null, second?.z ?? null];
    }, { firstId, secondId })).toEqual([2, 1]);

    await expect.poll(async () => page.evaluate(ids => {
      const firstEl = document.getElementById(`node-${ids.firstId}`);
      const secondEl = document.getElementById(`node-${ids.secondId}`);
      const firstZ = firstEl ? Number(getComputedStyle(firstEl).zIndex) : null;
      const secondZ = secondEl ? Number(getComputedStyle(secondEl).zIndex) : null;
      return { firstZ, secondZ, firstAboveSecond: firstZ !== null && secondZ !== null && firstZ > secondZ };
    }, { firstId, secondId })).toEqual({ firstZ: 2, secondZ: 1, firstAboveSecond: true });

    await page.reload();

    await expect.poll(async () => page.evaluate(ids => {
      const first = state.nodes.find(node => node.id === ids.firstId);
      const second = state.nodes.find(node => node.id === ids.secondId);
      return [first?.z ?? null, second?.z ?? null];
    }, { firstId, secondId })).toEqual([2, 1]);
  });

  test('canvasOrder metadata is created and persisted across reload', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    const initialOrder = await page.evaluate(() =>
      (state.canvasOrder || []).map(entry => `${entry.kind}:${entry.id}`)
    );

    expect(initialOrder.length).toBe(3);
    expect(initialOrder.filter(key => key.startsWith('arrow:')).length).toBe(1);
    expect(initialOrder.filter(key => key.startsWith('node:')).length).toBe(2);

    await page.reload();

    await expect.poll(async () => page.evaluate(() =>
      (state.canvasOrder || []).map(entry => `${entry.kind}:${entry.id}`)
    )).toEqual(initialOrder);
  });

  test('moving a connection updates unified canvasOrder across object types', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );
    const arrowId = await page.evaluate(() => state.arrows[0].id);

    await page.evaluate(() => deselect());
    await page.evaluate(() => moveArrowLayer(state.arrows[0].id, 'front'));

    await expect.poll(async () => page.evaluate(() =>
      (state.canvasOrder || []).map(entry => `${entry.kind}:${entry.id}`)
    )).toEqual([
      `node:${fromId}`,
      `node:${toId}`,
      `arrow:${arrowId}`
    ]);
  });

  test('moving a connection to front places it above nodes visually', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    const arrowId = await page.evaluate(() => state.arrows[0].id);
    await page.evaluate(() => deselect());

    await page.evaluate(id => moveArrowLayer(id, 'front'), arrowId);

    await expect.poll(async () => page.evaluate(({ fromId, arrowId }) => {
      const arrowZ = Number(getComputedStyle(document.querySelector(`.arrow-object[data-arrow-id="${arrowId}"]`)).zIndex || 0);
      const nodeZ = Number(getComputedStyle(document.getElementById(`node-${fromId}`)).zIndex || 0);
      return { arrowAboveNode: arrowZ > nodeZ };
    }, { fromId, arrowId })).toEqual({ arrowAboveNode: true });
  });

  test('moving a connection refreshes node z-indexes immediately', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    const arrowId = await page.evaluate(() => state.arrows[0].id);
    await page.evaluate(() => deselect());
    await page.evaluate(id => moveArrowLayer(id, 'backward'), arrowId);

    await expect.poll(async () => page.evaluate(toId => {
      const node = state.nodes.find(item => item.id === toId);
      const nodeEl = document.getElementById(`node-${toId}`);
      return {
        domZ: nodeEl ? Number(getComputedStyle(nodeEl).zIndex || 0) : null,
        expectedZ: getRenderedNodeLayerValue(node)
      };
    }, toId)).toEqual({ domZ: 3, expectedZ: 3 });
  });

  test('context toolbar appears for selected node and can move it forward', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 880, 640);
    await addNode(page, 'external', 940, 700);
    const [firstId, secondId] = await getNodeIds(page);

  await page.evaluate(id => selectNode(id), firstId);
  await expect(page.locator('#context-toolbar')).toHaveClass(/visible/);
  await expect(page.locator('#context-toolbar')).toContainText('Forward');
  await expect(page.locator('#context-toolbar')).toContainText('Style');
  await expect(page.locator('#context-toolbar')).not.toContainText('Duplicate');
  await page.evaluate(() => {
    document.querySelector('#context-toolbar button[title="Move forward"]')?.click();
  });

    await expect.poll(async () => page.evaluate(ids => {
      const first = state.nodes.find(node => node.id === ids.firstId);
      const second = state.nodes.find(node => node.id === ids.secondId);
      return [first?.z ?? null, second?.z ?? null];
    }, { firstId, secondId })).toEqual([2, 1]);
  });

  test('context toolbar more menu can move a node to front and back', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 920, 680);
    await addNode(page, 'internal', 980, 740);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), firstId);
  await page.evaluate(() => {
    document.querySelector('#context-toolbar button[title="More actions"]')?.click();
  });
  await expect(page.locator('#context-toolbar .context-toolbar-menu')).toBeVisible();
  await expect(page.locator('#context-toolbar .context-toolbar-menu')).toContainText('Duplicate');
  await page.evaluate(() => {
    [...document.querySelectorAll('#context-toolbar .context-toolbar-menu-item')]
      .find(btn => btn.textContent.trim() === 'To front')?.click();
  });

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
    }, [firstId, secondId, thirdId])).toEqual([3, 1, 2]);

    await page.evaluate(id => selectNode(id), thirdId);
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="More actions"]')?.click();
      [...document.querySelectorAll('#context-toolbar .context-toolbar-menu-item')]
        .find(btn => btn.textContent.trim() === 'To back')?.click();
    });

  await expect.poll(async () => page.evaluate(ids => {
    return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
  }, [firstId, secondId, thirdId])).toEqual([3, 2, 1]);
});

test('context toolbar can toggle style brush from the primary row', async ({ page }) => {
  await bootFresh(page);

  await addNode(page, 'internal', 860, 620);
  const [nodeId] = await getNodeIds(page);

  await page.evaluate(id => selectNode(id), nodeId);
  await page.evaluate(() => {
    document.querySelector('#context-toolbar button[title="Start style brush"]')?.click();
  });

  await expect(page.locator('#style-brush-banner')).toHaveClass(/active/);
  await expect(page.locator('#context-toolbar button[title="Cancel style brush"]')).toBeVisible();

  await page.evaluate(() => {
    document.querySelector('#context-toolbar button[title="Cancel style brush"]')?.click();
  });

  await expect(page.locator('#style-brush-banner')).not.toHaveClass(/active/);
});

test('context toolbar more menu uses shared menu icons and dividers', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 920, 680);
    const [firstId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), firstId);
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="More actions"]')?.click();
    });

  await expect(page.locator('#context-toolbar .context-toolbar-menu .app-menu-item-icon svg')).toHaveCount(8);
    await expect(page.locator('#context-toolbar .context-toolbar-menu .app-menu-divider')).toHaveCount(3);
  });

  test('context toolbar can quick connect a node to another node', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 980, 700);
    const [sourceId, targetId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), sourceId);
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="Quick connect to another node"]')?.click();
    });

    await expect(page.locator('#quick-connect-banner')).toHaveClass(/active/);
    await expect(page.locator('#context-toolbar')).not.toHaveClass(/visible/);

    await completeQuickConnect(page, sourceId, targetId);

    await expect(page.locator('#quick-connect-banner')).not.toHaveClass(/active/);
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => {
      const arrow = state.arrows[0];
      return arrow ? { from: arrow.from, to: arrow.to, direction: arrow.direction, lineStyle: arrow.lineStyle } : null;
    })).toEqual({ from: sourceId, to: targetId, direction: 'directed', lineStyle: 'curved' });
  });

  test('quick connect mode cancels on escape', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [sourceId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), sourceId);
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="Quick connect to another node"]')?.click();
    });

    await expect(page.locator('#quick-connect-banner')).toHaveClass(/active/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#quick-connect-banner')).not.toHaveClass(/active/);
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(0);
  });

  test('node layer controls can move a node backward and to the back', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 840, 620);
    await addNode(page, 'external', 900, 660);
    await addNode(page, 'internal', 960, 700);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
    }, [firstId, secondId, thirdId])).toEqual([1, 2, 3]);

    await page.evaluate(id => selectNode(id), thirdId);
    await openLayerOrderSection(page);
    await page.getByRole('button', { name: 'Backward' }).click();

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
    }, [firstId, secondId, thirdId])).toEqual([1, 3, 2]);

    await page.getByRole('button', { name: 'To back' }).click();

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
    }, [firstId, secondId, thirdId])).toEqual([2, 3, 1]);
  });

  test('sidebar can start relative node layering mode and place a node in front of another node', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 840, 620);
    await addNode(page, 'external', 920, 680);
    await addNode(page, 'internal', 1000, 740);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), firstId);
    await openLayerOrderSection(page);
    await page.getByRole('button', { name: 'In front of...' }).click();

    await expect(page.locator('#layer-target-banner')).toHaveClass(/active/);
    await expect(page.locator('#layer-target-banner')).toContainText('bring this item in front of it');
    await expect(page.locator('#context-toolbar')).not.toHaveClass(/visible/);

    await page.locator(`#node-${secondId}`).click();

    await expect(page.locator('#layer-target-banner')).not.toHaveClass(/active/);
    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
    }, [firstId, secondId, thirdId])).toEqual([2, 1, 3]);
  });

  test('toolbar more menu can start relative node layering mode and place a node behind another node', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 840, 620);
    await addNode(page, 'external', 920, 680);
    await addNode(page, 'internal', 1000, 740);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), thirdId);
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="More actions"]')?.click();
      [...document.querySelectorAll('#context-toolbar .context-toolbar-menu-item')]
        .find(btn => btn.textContent.trim() === 'Send behind...')?.click();
    });

    await expect(page.locator('#layer-target-banner')).toHaveClass(/active/);
    await expect(page.locator('#layer-target-banner')).toContainText('place this item behind it');

    await page.locator(`#node-${firstId}`).click();

    await expect(page.locator('#layer-target-banner')).not.toHaveClass(/active/);
    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
    }, [firstId, secondId, thirdId])).toEqual([2, 3, 1]);
  });

  test('overlapping nodes select the node on the top layer', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 920, 660);
    await addNode(page, 'external', 920, 660);
    const [bottomId, topId] = await getNodeIds(page);
    const overlapBox = await page.locator(`#node-${topId}`).boundingBox();

    if (!overlapBox) {
      throw new Error('Could not resolve overlapping node bounds');
    }

    const overlapPoint = {
      x: overlapBox.x + overlapBox.width / 2,
      y: overlapBox.y + overlapBox.height / 2
    };

    await expect.poll(async () => page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      const host = el?.closest('.node');
      return host?.id || null;
    }, overlapPoint)).toBe(`node-${topId}`);

    await page.evaluate(id => selectNode(id), bottomId);
    await openLayerOrderSection(page);
    await page.getByRole('button', { name: 'To front' }).click();

    await expect.poll(async () => page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      const host = el?.closest('.node');
      return host?.id || null;
    }, overlapPoint)).toBe(`node-${bottomId}`);
  });

  test('boundaries stay below connections while cards remain above them', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'boundary', 820, 560);
    await addNode(page, 'boundary', 960, 560);
    await addNode(page, 'internal', 760, 620);
    await addNode(page, 'external', 1220, 620);

    const ids = await getNodeIds(page);
    const [firstBoundaryId, secondBoundaryId, fromId, toId] = ids;

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    await page.evaluate(id => {
      selectNode(id);
      moveNodeLayer(id, 'back');
    }, firstBoundaryId);

    await expect.poll(async () => page.evaluate(({ firstBoundaryId, secondBoundaryId }) => {
      const arrowZ = Math.max(0, ...[...document.querySelectorAll('.arrow-object')]
        .map(el => Number(getComputedStyle(el).zIndex || 0)));
      const firstBoundaryZ = Number(getComputedStyle(document.getElementById(`node-${firstBoundaryId}`)).zIndex || 0);
      const secondBoundaryZ = Number(getComputedStyle(document.getElementById(`node-${secondBoundaryId}`)).zIndex || 0);
      return {
        arrowZ,
        firstBoundaryBelowArrow: firstBoundaryZ < arrowZ,
        secondBoundaryBelowArrow: secondBoundaryZ < arrowZ
      };
    }, { firstBoundaryId, secondBoundaryId })).toEqual({ arrowZ: 5, firstBoundaryBelowArrow: true, secondBoundaryBelowArrow: true });
  });

  test('selected connections temporarily rise above cards for editing', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 820, 620);
    await addNode(page, 'external', 1140, 620);
    const [fromId, toId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    await page.evaluate(() => deselect());

    const arrowId = await page.evaluate(() => state.arrows[0].id);
    const baseArrowZ = await page.evaluate(id => {
      const el = document.querySelector(`.arrow-object[data-arrow-id="${id}"]`);
      return el ? Number(getComputedStyle(el).zIndex || 0) : null;
    }, arrowId);

    await page.evaluate(() => selectArrow(state.arrows[0].id));

    await expect.poll(async () => page.evaluate(({ fromId, arrowId, baseArrowZ }) => {
      const arrowEl = document.querySelector(`.arrow-object[data-arrow-id="${arrowId}"]`);
      const arrowZ = arrowEl ? Number(getComputedStyle(arrowEl).zIndex || 0) : null;
      const nodeZ = Number(getComputedStyle(document.getElementById(`node-${fromId}`)).zIndex || 0);
      return {
        arrowAboveNode: arrowZ !== null && arrowZ > nodeZ,
        selectedBoostApplied: arrowZ !== null && baseArrowZ !== null && arrowZ > baseArrowZ
      };
    }, { fromId, arrowId, baseArrowZ })).toEqual({ arrowAboveNode: true, selectedBoostApplied: true });
  });

  test('nodes sidebar can search and filter the node list', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 980, 700);

    await page.evaluate(() => {
      const internal = state.nodes.find(n => n.type === 'internal');
      const external = state.nodes.find(n => n.type === 'external');
      internal.tag = 'ERP';
      internal.title = 'Enterprise Planning';
      external.tag = 'CRM';
      external.title = 'Customer Portal';
      render();
    });

    await page.locator('#sidebar .sb-header', { hasText: 'Nodes' }).click();
    await page.locator('#node-list-search').fill('erp');
    await expect(page.locator('#node-list .node-list-item')).toHaveCount(1);
    await expect(page.locator('#node-list .node-list-item')).toContainText('ERP');

    await page.locator('#node-list .node-list-item').click();
    await expect.poll(async () => page.evaluate(() => selectedNode)).toBeTruthy();

    await page.locator('#node-list-search').fill('missing');
    await expect(page.locator('#node-list .node-list-empty')).toHaveText('No matching nodes');
  });

  test('sidebar prioritizes properties and defaults nodes and legend to collapsed', async ({ page }) => {
    await bootFresh(page);

    const headers = await page.locator('#sidebar .sb-header').allTextContents();
    expect(headers[0]).toContain('Palette');
    expect(headers[1]).toContain('Properties');
    expect(headers[2]).toContain('Nodes');
    expect(headers[3]).toContain('Legend');

    await expect(page.locator('#sidebar .sb-section').nth(2).locator('.sb-body')).toHaveClass(/hidden/);
    await expect(page.locator('#sidebar .sb-section').nth(3).locator('.sb-body')).toHaveClass(/hidden/);
  });

  test('selected node properties are grouped into identity appearance structure and arrange', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await page.locator('.node.internal').first().click();

    await expect(page.locator('#props-body .prop-group-title')).toHaveText(['Identity', 'Diagram Link', 'Appearance', 'Structure', 'Arrange']);
  });

test('selected connection properties are grouped and prioritize route titles over tags', async ({ page }) => {
  await bootFresh(page);

  await addNode(page, 'internal', 760, 520);
  await addNode(page, 'external', 1020, 640);

  await page.evaluate(() => {
    state.nodes[0].tag = 'ERP';
    state.nodes[0].title = 'Enterprise Planning';
    state.nodes[1].tag = 'CRM';
    state.nodes[1].title = 'Customer Portal';
    state.arrows.push({
      id: 'a-panel-test',
      from: state.nodes[0].id,
      to: state.nodes[1].id,
      fromPos: 'e',
      toPos: 'w',
      direction: 'directed',
      lineStyle: 'curved',
      strokeStyle: 'solid',
      bend: 0,
      orthoY: 0,
      labelDx: 0,
      labelDy: 0,
      color: getComputedStyle(document.documentElement).getPropertyValue('--arrow-color').trim() || '#c16d23'
    });
    render();
  });

  await page.evaluate(() => selectArrow('a-panel-test'));

  await expect(page.locator('#props-body .prop-group-title')).toHaveText(['Route', 'Style', 'Arrange']);
  await expect(page.locator('#props-body .prop-group').first()).toContainText('Enterprise Planning');
  await expect(page.locator('#props-body .prop-group').first()).toContainText('Customer Portal');
    await expect(page.locator('#props-body .prop-group').first()).toContainText('ERP');
    await expect(page.locator('#props-body .prop-group').first()).toContainText('CRM');
  });

  test('newly added nodes and pasted nodes land on the top layer', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 840, 620);
    await addNode(page, 'external', 940, 700);
    const [firstId, secondId] = await getNodeIds(page);

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
    }, [firstId, secondId])).toEqual([1, 2]);

    await addNode(page, 'internal', 1040, 760);
    const afterAddIds = await getNodeIds(page);
    const newId = afterAddIds[2];

    await expect.poll(async () => page.evaluate(id => state.nodes.find(node => node.id === id)?.z ?? null, newId)).toBe(3);

    await page.evaluate(id => {
      selectNode(id);
      copySelectedNode();
      pasteNode();
    }, firstId);

    const afterPasteIds = await getNodeIds(page);
    expect(afterPasteIds).toHaveLength(4);
    const pastedId = afterPasteIds[afterPasteIds.length - 1];
    await expect.poll(async () => page.evaluate(id => state.nodes.find(node => node.id === id)?.z ?? null, pastedId)).toBe(4);
  });

  test('shift-click toggles a mixed canvas selection', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await page.evaluate(() => {
      const label = createLabelAnnotationObject(1080, 680);
      label.text = 'Selected label';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);
      render();
    });
    const [nodeId] = await getNodeIds(page);
    const labelId = await page.evaluate(() => state.labels[0].id);

    await page.locator(`#node-${nodeId}`).click();
    await page.keyboard.down('Shift');
    await page.locator(`#label-${labelId}`).click();
    await page.keyboard.up('Shift');

    await expect.poll(async () => page.evaluate(() => ({
      count: selectedCanvasObjects.length,
      keys: selectedCanvasObjects.map(entry => `${entry.kind}:${entry.id}`).sort()
    }))).toEqual({
      count: 2,
      keys: [`label:${labelId}`, `node:${nodeId}`].sort()
    });

    await page.keyboard.down('Shift');
    await page.locator(`#label-${labelId}`).click();
    await page.keyboard.up('Shift');

    await expect.poll(async () => page.evaluate(() => selectedCanvasObjects.map(entry => `${entry.kind}:${entry.id}`))).toEqual([`node:${nodeId}`]);
  });

  test('empty-space marquee can select mixed canvas objects', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 820, 580);
    await addNode(page, 'external', 1080, 760);
    await page.evaluate(() => {
      const label = createLabelAnnotationObject(980, 640);
      label.text = 'Marquee label';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);
      const arrow = {
        id: 'multi-marquee-arrow',
        from: state.nodes[0].id,
        to: state.nodes[1].id,
        fromPos: 'e',
        toPos: 'w',
        direction: 'directed',
        lineStyle: 'curved',
        strokeStyle: 'solid',
        label: '',
        labelOffsetX: 0,
        labelOffsetY: 0,
        color: '',
        dash: false,
        bend: 0,
        orthoY: 0,
        z: 1
      };
      state.arrows.push(arrow);
      appendCanvasOrderEntry('arrow', arrow.id);
      render();
    });

    await marqueeSelect(page, 700, 470, 1350, 980);

    await expect.poll(async () => page.evaluate(() => ({
      count: selectedCanvasObjects.length,
      kinds: selectedCanvasObjects.map(entry => entry.kind).sort()
    }))).toEqual({
      count: 4,
      kinds: ['arrow', 'label', 'node', 'node']
    });
  });

  test('marquee-selected boundaries show selected styling and sidebar counts them separately', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'boundary', 860, 580);
    await addNode(page, 'internal', 1040, 700);

    await marqueeSelect(page, 720, 500, 1220, 860);

    const [boundaryId, nodeId] = await getNodeIds(page);
    await expect.poll(async () => page.evaluate(({ boundaryId, nodeId }) => ({
      boundarySelected: document.getElementById(`node-${boundaryId}`)?.classList.contains('selected') || false,
      nodeSelected: document.getElementById(`node-${nodeId}`)?.classList.contains('selected') || false,
      boundaryBorder: getComputedStyle(document.getElementById(`node-${boundaryId}`)).borderColor
    }), { boundaryId, nodeId })).toMatchObject({
      boundarySelected: true,
      nodeSelected: true
    });

    await expect(page.locator('#props-body .prop-group').first()).toContainText('1 boundary, 1 node');
  });

  test('connection marquee ignores single-point crossing overlap', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      state.nodes = [
        { id: 'cross-a1', type: 'internal', tag: 'A1', title: 'A1', subtitle: '', x: 760, y: 520, w: 180, h: 90, color: '', textColor: '', subtitleColor: '', functions: [] },
        { id: 'cross-a2', type: 'internal', tag: 'A2', title: 'A2', subtitle: '', x: 1120, y: 760, w: 180, h: 90, color: '', textColor: '', subtitleColor: '', functions: [] },
        { id: 'cross-b1', type: 'internal', tag: 'B1', title: 'B1', subtitle: '', x: 1120, y: 520, w: 180, h: 90, color: '', textColor: '', subtitleColor: '', functions: [] },
        { id: 'cross-b2', type: 'internal', tag: 'B2', title: 'B2', subtitle: '', x: 760, y: 760, w: 180, h: 90, color: '', textColor: '', subtitleColor: '', functions: [] }
      ];
      state.arrows = [
        { id: 'cross-arrow-1', from: 'cross-a1', to: 'cross-a2', fromPos: 'e', toPos: 'w', direction: 'directed', label: '', color: '', dash: false, bend: 0, lineStyle: 'straight' },
        { id: 'cross-arrow-2', from: 'cross-b1', to: 'cross-b2', fromPos: 'w', toPos: 'e', direction: 'directed', label: '', color: '', dash: false, bend: 0, lineStyle: 'straight' }
      ];
      state.labels = [];
      state.icons = [];
      rebuildCanvasOrderFromLegacyLayers();
      selectedCanvasObjects = [];
      primarySelectedCanvasObject = null;
      selectedNode = null;
      selectedArrow = null;
      render();
    });

    await marqueeSelect(page, 1010, 640, 1050, 680);

    await expect.poll(async () => page.evaluate(() => ({
      selectedCount: selectedCanvasObjects.length,
      selectedKinds: selectedCanvasObjects.map(entry => entry.kind),
      allArrows: selectedCanvasObjects.every(entry => entry.kind === 'arrow')
    }))).toEqual({
      selectedCount: 1,
      selectedKinds: ['arrow'],
      allArrows: true
    });
  });

  test('dragging one selected node moves the selected group together', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 820, 620);
    await addNode(page, 'external', 1040, 700);
    const [firstId, secondId] = await getNodeIds(page);

    await page.locator(`#node-${firstId}`).click();
    await page.keyboard.down('Shift');
    await page.locator(`#node-${secondId}`).click();
    await page.keyboard.up('Shift');

    const before = await page.evaluate(ids => ids.map(id => {
      const node = state.nodes.find(item => item.id === id);
      return { id, x: node.x, y: node.y };
    }), [firstId, secondId]);

    await dragBy(page, `#node-${firstId}`, 120, 80);

    await expect.poll(async () => page.evaluate(ids => ids.map(id => {
      const node = state.nodes.find(item => item.id === id);
      return { id, x: node.x, y: node.y };
    }), [firstId, secondId])).toEqual(before.map(entry => ({
      ...entry,
      x: entry.x + 120,
      y: entry.y + 80
    })));
  });

  test('copy paste and delete work across a mixed selection', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await page.evaluate(() => {
      const label = createLabelAnnotationObject(1040, 680);
      label.text = 'Copy label';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);
      render();
    });
    const [nodeId] = await getNodeIds(page);
    const labelId = await page.evaluate(() => state.labels[0].id);

    await page.locator(`#node-${nodeId}`).click();
    await page.keyboard.down('Shift');
    await page.locator(`#label-${labelId}`).click();
    await page.keyboard.up('Shift');

    await page.locator('body').press('Control+c');
    await page.locator('body').press('Control+v');

    await expect.poll(async () => page.evaluate(() => ({
      nodes: state.nodes.length,
      labels: state.labels.length,
      selected: selectedCanvasObjects.length
    }))).toEqual({
      nodes: 2,
      labels: 2,
      selected: 2
    });

    await page.locator('body').press('Delete');

    await expect.poll(async () => page.evaluate(() => ({
      nodes: state.nodes.length,
      labels: state.labels.length,
      selected: selectedCanvasObjects.length
    }))).toEqual({
      nodes: 1,
      labels: 1,
      selected: 0
    });
  });

  test('undo after deleting multiple connections persists after reload', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 560);
    await addNode(page, 'internal', 980, 560);
    await addNode(page, 'external', 1200, 560);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await dragBetween(page, `#node-${firstId} .conn-point[data-pos="e"]`, `#node-${secondId} .conn-point[data-pos="w"]`);
    await dragBetween(page, `#node-${secondId} .conn-point[data-pos="e"]`, `#node-${thirdId} .conn-point[data-pos="w"]`);

    const [firstArrowId, secondArrowId] = await page.evaluate(() => state.arrows.map(arrow => arrow.id));

    await page.evaluate(id => selectArrow(id), firstArrowId);
    await page.keyboard.down('Shift');
    await page.evaluate(id => selectArrow(id, { additive: true }), secondArrowId);
    await page.keyboard.up('Shift');

    await page.locator('body').press('Delete');
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(0);

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(() => state.arrows.map(arrow => arrow.id))).toEqual([firstArrowId, secondArrowId]);

    await page.reload();
    await expect.poll(async () => page.evaluate(() => state.arrows.map(arrow => arrow.id))).toEqual([firstArrowId, secondArrowId]);
  });

  test('redo after deleting multiple connections persists after reload', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 560);
    await addNode(page, 'internal', 980, 560);
    await addNode(page, 'external', 1200, 560);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await dragBetween(page, `#node-${firstId} .conn-point[data-pos="e"]`, `#node-${secondId} .conn-point[data-pos="w"]`);
    await dragBetween(page, `#node-${secondId} .conn-point[data-pos="e"]`, `#node-${thirdId} .conn-point[data-pos="w"]`);

    const [firstArrowId, secondArrowId] = await page.evaluate(() => state.arrows.map(arrow => arrow.id));

    await page.evaluate(id => selectArrow(id), firstArrowId);
    await page.keyboard.down('Shift');
    await page.evaluate(id => selectArrow(id, { additive: true }), secondArrowId);
    await page.keyboard.up('Shift');

    await page.locator('body').press('Delete');
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(0);

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(() => state.arrows.map(arrow => arrow.id))).toEqual([firstArrowId, secondArrowId]);

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(0);

    await page.reload();
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(0);
  });

  test('undo and redo restore mixed selection delete', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await page.evaluate(() => {
      const label = createLabelAnnotationObject(1080, 680);
      label.text = 'Delete me';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);
      render();
    });
    const [nodeId] = await getNodeIds(page);
    const labelId = await page.evaluate(() => state.labels[0].id);

    await page.locator(`#node-${nodeId}`).click();
    await page.keyboard.down('Shift');
    await page.locator(`#label-${labelId}`).click();
    await page.keyboard.up('Shift');

    await page.locator('body').press('Delete');
    await expect.poll(async () => page.evaluate(() => ({
      nodes: state.nodes.length,
      labels: state.labels.length
    }))).toEqual({ nodes: 0, labels: 0 });

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(() => ({
      nodes: state.nodes.length,
      labels: state.labels.length
    }))).toEqual({ nodes: 1, labels: 1 });

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(() => ({
      nodes: state.nodes.length,
      labels: state.labels.length
    }))).toEqual({ nodes: 0, labels: 0 });
  });

  test('undo and redo restore node drag positions', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 620);
    const [nodeId] = await getNodeIds(page);
    const before = await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      return { x: node.x, y: node.y };
    }, nodeId);

    await dragBy(page, `#node-${nodeId}`, 80, 50);
    const moved = await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      return { x: node.x, y: node.y };
    }, nodeId);
    expect(moved).not.toEqual(before);

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      return { x: node.x, y: node.y };
    }, nodeId)).toEqual(before);

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      return { x: node.x, y: node.y };
    }, nodeId)).toEqual(moved);
  });

  test('undo and redo restore grouped drag positions', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1120, 700);
    const [firstId, secondId] = await getNodeIds(page);
    const before = await page.evaluate(ids => ids.map(id => {
      const node = state.nodes.find(item => item.id === id);
      return { id, x: node.x, y: node.y };
    }), [firstId, secondId]);

    await page.locator(`#node-${firstId}`).click();
    await page.keyboard.down('Shift');
    await page.locator(`#node-${secondId}`).click();
    await page.keyboard.up('Shift');
    await dragBy(page, `#node-${firstId}`, 90, 40);

    const moved = await page.evaluate(ids => ids.map(id => {
      const node = state.nodes.find(item => item.id === id);
      return { id, x: node.x, y: node.y };
    }), [firstId, secondId]);
    expect(moved).not.toEqual(before);

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(ids => ids.map(id => {
      const node = state.nodes.find(item => item.id === id);
      return { id, x: node.x, y: node.y };
    }), [firstId, secondId])).toEqual(before);

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(ids => ids.map(id => {
      const node = state.nodes.find(item => item.id === id);
      return { id, x: node.x, y: node.y };
    }), [firstId, secondId])).toEqual(moved);
  });

  test('undo and redo restore icon resize', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      const icon = createIconAnnotationObject(980, 660, {
        iconKey: 'gear',
        iconTitle: 'Gear',
        svgMarkup: getBuiltinIconDefinition('gear').svg
      });
      state.icons.push(icon);
      appendCanvasOrderEntry('icon', icon.id);
      render();
      selectIcon(icon.id);
    });

    const handle = page.locator('.canvas-annotation.annotation-icon .annotation-icon-resize');
    await page.locator('.canvas-annotation.annotation-icon').hover();
    await expect(handle).toBeVisible();
    const box = await handle.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 28, box.y + box.height / 2 + 24);
    await page.mouse.up();

    const resized = await page.evaluate(() => state.icons[0].size);
    expect(resized).toBeGreaterThan(40);

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(() => state.icons[0].size)).toBe(40);

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(() => state.icons[0].size)).toBe(resized);
  });

  test('undo and redo restore node layer reordering', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 820, 620);
    await addNode(page, 'external', 940, 680);
    await addNode(page, 'internal', 1060, 740);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    const before = await page.evaluate(ids => ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null), [firstId, secondId, thirdId]);
    await page.evaluate(id => moveNodeLayer(id, 'front'), firstId);
    const moved = await page.evaluate(ids => ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null), [firstId, secondId, thirdId]);
    expect(moved).not.toEqual(before);

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(ids => ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null), [firstId, secondId, thirdId])).toEqual(before);

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(ids => ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null), [firstId, secondId, thirdId])).toEqual(moved);
  });

  test('undo and redo restore grouped layer moves in shared canvas order', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await page.evaluate(() => {
      const label = createLabelAnnotationObject(1050, 620);
      label.text = 'Layered label';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);
      const icon = createIconAnnotationObject(1120, 700, {
        iconKey: 'gear',
        iconTitle: 'Gear',
        svgMarkup: getBuiltinIconDefinition('gear').svg
      });
      state.icons.push(icon);
      appendCanvasOrderEntry('icon', icon.id);
      render();
    });

    const labelId = await page.evaluate(() => state.labels[0].id);
    const iconId = await page.evaluate(() => state.icons[0].id);
    const before = await page.evaluate(() => state.canvasOrder.map(entry => `${entry.kind}:${entry.id}`));

    await page.evaluate(({ labelId, iconId }) => {
      replaceCanvasSelection([
        makeCanvasSelectionEntry('label', labelId),
        makeCanvasSelectionEntry('icon', iconId)
      ], makeCanvasSelectionEntry('icon', iconId));
      moveSelectedCanvasLayer('back');
    }, { labelId, iconId });

    const moved = await page.evaluate(() => state.canvasOrder.map(entry => `${entry.kind}:${entry.id}`));
    expect(moved).not.toEqual(before);

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(() => state.canvasOrder.map(entry => `${entry.kind}:${entry.id}`))).toEqual(before);

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(() => state.canvasOrder.map(entry => `${entry.kind}:${entry.id}`))).toEqual(moved);
  });

  test('undo and redo restore style brush application', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      addModeAt('internal', 860, 620);
      const node = state.nodes[0];
      node.textColor = '#224466';
      node.color = '#d9ecff';
      node.colorOpacity = 255;

      const label = createLabelAnnotationObject(1080, 660);
      label.text = 'Brush label';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);
      render();
      selectNode(node.id);
    });

    const labelId = await page.evaluate(() => state.labels[0].id);
    await page.getByRole('button', { name: 'Style Brush' }).click();
    await page.locator(`#label-${labelId}`).click();

    await expect.poll(async () => page.evaluate(() => ({
      textColor: state.labels[0].textColor,
      backgroundStyle: state.labels[0].backgroundStyle,
      fillColor: state.labels[0].fillColor
    }))).toEqual({
      textColor: '#224466',
      backgroundStyle: 'fill',
      fillColor: '#d9ecff'
    });

    await page.locator('body').press('Control+z');
    await expect.poll(async () => page.evaluate(() => ({
      textColor: state.labels[0].textColor || '',
      backgroundStyle: state.labels[0].backgroundStyle || 'none',
      fillColor: state.labels[0].fillColor || ''
    }))).toEqual({
      textColor: '',
      backgroundStyle: 'none',
      fillColor: ''
    });

    await page.locator('body').press('Control+y');
    await expect.poll(async () => page.evaluate(() => ({
      textColor: state.labels[0].textColor,
      backgroundStyle: state.labels[0].backgroundStyle,
      fillColor: state.labels[0].fillColor
    }))).toEqual({
      textColor: '#224466',
      backgroundStyle: 'fill',
      fillColor: '#d9ecff'
    });
  });

  test('style brush applies compatible styles from a node to a label and icon', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      addModeAt('internal', 860, 620);
      const node = state.nodes[0];
      node.textColor = '#224466';
      node.color = '#d9ecff';
      node.colorOpacity = 255;

      const label = createLabelAnnotationObject(1080, 660);
      label.text = 'Brush label';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);

      const icon = createIconAnnotationObject(1160, 720, {
        iconKey: 'gear',
        iconTitle: 'Gear',
        svgMarkup: getBuiltinIconDefinition('gear').svg
      });
      state.icons.push(icon);
      appendCanvasOrderEntry('icon', icon.id);
      render();
      selectNode(node.id);
    });

    await page.getByRole('button', { name: 'Style Brush' }).click();
    const labelId = await page.evaluate(() => state.labels[0].id);
    const iconId = await page.evaluate(() => state.icons[0].id);
    await page.locator(`#label-${labelId}`).click();
    await page.locator(`#icon-${iconId}`).click();

    await expect.poll(async () => page.evaluate(() => ({
      label: {
        textColor: state.labels[0].textColor,
        backgroundStyle: state.labels[0].backgroundStyle,
        fillColor: state.labels[0].fillColor
      },
      icon: {
        color: state.icons[0].color,
        backgroundStyle: state.icons[0].backgroundStyle,
        fillColor: state.icons[0].fillColor
      }
    }))).toEqual({
      label: {
        textColor: '#224466',
        backgroundStyle: 'fill',
        fillColor: '#d9ecff'
      },
      icon: {
        color: '#224466',
        backgroundStyle: 'fill',
        fillColor: '#d9ecff'
      }
    });
  });

  test('style brush can start from an icon and apply compatible styles to a node and label', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      addModeAt('internal', 860, 620);
      const label = createLabelAnnotationObject(1080, 660);
      label.text = 'Brush label';
      state.labels.push(label);
      appendCanvasOrderEntry('label', label.id);

      const icon = createIconAnnotationObject(980, 700, {
        iconKey: 'gear',
        iconTitle: 'Gear',
        svgMarkup: getBuiltinIconDefinition('gear').svg
      });
      icon.color = '#6d2db7';
      icon.backgroundStyle = 'fill';
      icon.fillColor = '#efe3ff';
      icon.opacity = 0.7;
      state.icons.push(icon);
      appendCanvasOrderEntry('icon', icon.id);
      render();
      selectIcon(icon.id);
    });

    await page.getByRole('button', { name: 'Style Brush' }).click();
    const [nodeId] = await getNodeIds(page);
    const labelId = await page.evaluate(() => state.labels[0].id);
    await page.locator(`#node-${nodeId}`).click();
    await page.locator(`#label-${labelId}`).click();

    await expect.poll(async () => page.evaluate(() => ({
      node: {
        textColor: state.nodes[0].textColor,
        color: state.nodes[0].color,
        colorOpacity: state.nodes[0].colorOpacity
      },
      label: {
        textColor: state.labels[0].textColor,
        backgroundStyle: state.labels[0].backgroundStyle,
        fillColor: state.labels[0].fillColor,
        opacity: state.labels[0].opacity
      }
    }))).toEqual({
      node: {
        textColor: '#6d2db7',
        color: '#efe3ff',
        colorOpacity: 179
      },
      label: {
        textColor: '#6d2db7',
        backgroundStyle: 'fill',
        fillColor: '#efe3ff',
        opacity: 0.7
      }
    });
  });

  test('exported HTML keeps overlapping node layer order', async ({ page, context }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 920, 660);
    await addNode(page, 'external', 920, 660);
    const [firstId, secondId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), firstId);
    await openLayerOrderSection(page);
    await page.getByRole('button', { name: 'To front' }).click();

    const exportPayload = await page.evaluate(() => buildExportHTML({
      showGrid: false,
      showLegend: false,
      showHelp: false
    }));
    const exportPath = `playwright-layer-export-${Date.now()}.html`;
    fs.writeFileSync(exportPath, exportPayload.html, 'utf8');

    const exportPage = await context.newPage();
    await exportPage.goto(`/${exportPath}`);

    await expect.poll(async () => exportPage.locator('.node').count()).toBe(2);
    const zMap = await exportPage.evaluate(() => {
      return [...document.querySelectorAll('.node .node-title')]
        .map(el => {
          const host = el.closest('.node');
          return {
            title: el.textContent.trim(),
            z: host ? getComputedStyle(host).zIndex : null
          };
        });
    });

    expect(zMap.length).toBe(2);
    const topNode = zMap.find(entry => entry.z === '2');
    expect(topNode).toBeTruthy();
    expect(topNode.title).toContain('New System');

    await exportPage.close();
    fs.unlinkSync(exportPath);
  });

  test('layers panel can drag reorder node layers', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 840, 620);
    await addNode(page, 'external', 920, 680);
    await addNode(page, 'internal', 1000, 740);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await page.locator('#layers-toggle-btn').click();
    await expect(page.locator('#layers-panel')).toHaveClass(/open/);

    const firstHandle = page.locator(`#layers-panel .layers-row[data-kind="node"][data-id="${firstId}"] .layers-drag-handle`);
    const thirdRow = page.locator(`#layers-panel .layers-row[data-kind="node"][data-id="${thirdId}"]`);
    await firstHandle.dragTo(thirdRow, { targetPosition: { x: 20, y: 20 } });

    await expect.poll(async () => page.evaluate(ids => {
      const zValues = ids.map(id => state.nodes.find(node => node.id === id)?.z ?? null);
      const sorted = [...zValues].filter(v => v !== null).sort((a, b) => a - b);
      return {
        firstMoved: (zValues[0] || 0) > 1,
        normalized: JSON.stringify(sorted) === JSON.stringify([1, 2, 3])
      };
    }, [firstId, secondId, thirdId])).toEqual({ firstMoved: true, normalized: true });
  });

  test('layers panel drops nodes into the adjacent visual slot', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 840, 620);
    await addNode(page, 'external', 920, 680);
    await addNode(page, 'internal', 1000, 740);
    const [firstId, secondId, thirdId] = await getNodeIds(page);

    await page.locator('#layers-toggle-btn').click();
    await expect(page.locator('#layers-panel')).toHaveClass(/open/);

    await page.evaluate(({ thirdId, secondId }) => {
      applyLayersDrop('node', thirdId, 'node', secondId, 'after');
    }, { thirdId, secondId });

    await expect.poll(async () => page.evaluate(() =>
      getCanvasLayerEntries().map(entry => `${entry.kind}:${entry.id}`)
    )).toEqual([
      `node:${firstId}`,
      `node:${thirdId}`,
      `node:${secondId}`
    ]);
  });

  test('layers panel can drag reorder connection layers', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 520);
    await addNode(page, 'external', 1160, 520);
    await addNode(page, 'internal', 760, 820);
    await addNode(page, 'external', 1160, 820);
    const [topLeftId, topRightId, bottomLeftId, bottomRightId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${topLeftId} .conn-point[data-pos="e"]`,
      `#node-${bottomRightId} .conn-point[data-pos="w"]`
    );
    await dragBetween(
      page,
      `#node-${bottomLeftId} .conn-point[data-pos="e"]`,
      `#node-${topRightId} .conn-point[data-pos="w"]`
    );
    const [firstArrowId, secondArrowId] = await page.evaluate(() => state.arrows.map(arrow => arrow.id));

    await page.locator('#layers-toggle-btn').click();
    await expect(page.locator('#layers-panel')).toHaveClass(/open/);

    const secondHandle = page.locator(`#layers-panel .layers-row[data-kind="arrow"][data-id="${secondArrowId}"] .layers-drag-handle`);
    const firstRow = page.locator(`#layers-panel .layers-row[data-kind="arrow"][data-id="${firstArrowId}"]`);
    const firstRowBox = await firstRow.boundingBox();
    if (!firstRowBox) {
      throw new Error('Could not resolve first connection layer row');
    }
    await secondHandle.dragTo(firstRow, { targetPosition: { x: 20, y: Math.max(4, firstRowBox.height - 4) } });

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.arrows.find(arrow => arrow.id === id)?.z ?? null);
    }, [firstArrowId, secondArrowId])).toEqual([2, 1]);
  });

  test('context toolbar stays visible while layers panel is open', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 650);
    const [nodeId] = await getNodeIds(page);

    await page.evaluate(id => selectNode(id), nodeId);
    await page.locator('#layers-toggle-btn').click();

    await expect(page.locator('#layers-panel')).toHaveClass(/open/);
    await expect(page.locator('#context-toolbar')).toHaveClass(/visible/);
    await expect(page.locator('#context-toolbar')).toContainText('Forward');
  });

  test('layers panel filter can switch between nodes and connections', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 840, 620);
    await addNode(page, 'external', 1120, 620);
    const [fromId, toId] = await getNodeIds(page);
    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    await page.locator('#layers-toggle-btn').click();
    await expect(page.locator('#layers-panel')).toHaveClass(/open/);

    await page.locator('#layers-panel-filter .layers-filter-btn[data-filter="nodes"]').click();
    await expect(page.locator('#layers-panel .layers-section[data-section="nodes"]')).toBeVisible();
    await expect(page.locator('#layers-panel .layers-section[data-section="connections"]')).toHaveCount(0);

    await page.locator('#layers-panel-filter .layers-filter-btn[data-filter="connections"]').click();
    await expect(page.locator('#layers-panel .layers-section[data-section="connections"]')).toBeVisible();
    await expect(page.locator('#layers-panel .layers-section[data-section="nodes"]')).toHaveCount(0);

    await page.locator('#layers-panel-filter .layers-filter-btn[data-filter="all"]').click();
    await expect(page.locator('#layers-panel .layers-section[data-section="nodes"]')).toBeVisible();
    await expect(page.locator('#layers-panel .layers-section[data-section="connections"]')).toBeVisible();
  });

  test('layers panel scrolls selected item into view', async ({ page }) => {
    await bootFresh(page);

    for (let i = 0; i < 30; i += 1) {
      await addNode(page, 'internal', 820 + (i % 3) * 120, 560 + i * 28);
    }
    const ids = await getNodeIds(page);
    const targetId = ids[ids.length - 1];

    await page.locator('#layers-toggle-btn').click();
    await expect(page.locator('#layers-panel')).toHaveClass(/open/);
    await page.evaluate(() => {
      const body = document.getElementById('layers-panel-body');
      if (body) body.scrollTop = 0;
    });

    await page.evaluate(id => selectNode(id), targetId);

    await expect.poll(async () => page.evaluate(id => {
      const body = document.getElementById('layers-panel-body');
      const row = document.querySelector(`#layers-panel .layers-row[data-kind="node"][data-id="${id}"]`);
      if (!body || !row) return false;
      const bodyRect = body.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      return rowRect.top >= bodyRect.top && rowRect.bottom <= bodyRect.bottom;
    }, targetId)).toBe(true);

    await expect(page.locator(`#layers-panel .layers-row[data-kind="node"][data-id="${targetId}"]`)).toHaveClass(/selected/);
  });

  test('layers panel updates immediately when a selected node fill color changes', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await page.locator('#layers-toggle-btn').click();
    await page.locator('.node.internal').first().click();

    await page.locator('.prop-row input[type="color"]').first().evaluate((el, value) => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, '#ff3366');

    await expect.poll(async () => page.locator('#layers-panel .layers-row.selected .layers-node-preview svg rect').first().getAttribute('fill')).toContain('#ff3366');
  });

  test('undo and redo restore node changes', async ({ page }) => {
    await bootFresh(page);

    await addNode(page);
    await expect(page.locator('.node')).toHaveCount(1);

    await expect(page.locator('#undo-btn')).toBeEnabled();
    await page.locator('#undo-btn').click();
    await expect(page.locator('.node')).toHaveCount(0);

    await expect(page.locator('#redo-btn')).toBeEnabled();
    await page.locator('#redo-btn').click();
    await expect(page.locator('.node')).toHaveCount(1);
  });

  test('draft autosave survives a reload', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 880, 620);
    await addNode(page, 'external', 1180, 620);
    await expect(page.locator('.node')).toHaveCount(2);

    await page.reload();

    await expect(page.locator('.node')).toHaveCount(2);
    await expect(page.locator('#node-count')).toHaveText('2');
  });

  test('blank draft uses the default document title and subtitle', async ({ page }) => {
    await bootFresh(page);

    await expect(page.locator('#diagram-title-input')).toHaveValue(BLANK_TITLE);
    await expect(page.locator('#diagram-subtitle-input')).toHaveValue(BLANK_SUBTITLE);
    await expect(page.locator('#document-panel-preview-title')).toHaveText(BLANK_TITLE);
    await expect(page.locator('#document-panel-preview-subtitle')).toHaveText(BLANK_SUBTITLE);
  });

  test('sample load applies the sample document title and subtitle', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      loadSampleIntoCurrentDraft();
    });

    await expect(page.locator('#diagram-title-input')).toHaveValue(SAMPLE_TITLE);
    await expect(page.locator('#diagram-subtitle-input')).toHaveValue(SAMPLE_SUBTITLE);
    await expect(page.locator('#document-panel-preview-title')).toHaveText(SAMPLE_TITLE);
    await expect(page.locator('#document-panel-preview-subtitle')).toHaveText(SAMPLE_SUBTITLE);
  });

  test('creating a new draft resets document metadata to the blank defaults', async ({ page }) => {
    await bootFresh(page);

    await page.locator('#diagram-title-input').fill('Temporary Working Title');
    await page.locator('#diagram-subtitle-input').fill('Temporary working subtitle');
    await page.evaluate(() => {
      createDraftFromPayload(createBlankDiagramPayload(), 'Fresh Draft', { activate: true });
      saveToLocalStorage();
    });

    await expect(page.locator('#active-draft-chip')).toContainText('Fresh Draft');
    await expect(page.locator('#diagram-title-input')).toHaveValue(BLANK_TITLE);
    await expect(page.locator('#diagram-subtitle-input')).toHaveValue(BLANK_SUBTITLE);
  });

  test('sample document metadata persists after reload', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      loadSampleIntoCurrentDraft();
    });

    await page.reload();

    await expect(page.locator('#diagram-title-input')).toHaveValue(SAMPLE_TITLE);
    await expect(page.locator('#diagram-subtitle-input')).toHaveValue(SAMPLE_SUBTITLE);
    await expect(page.locator('#document-panel-preview-title')).toHaveText(SAMPLE_TITLE);
    await expect(page.locator('#document-panel-preview-subtitle')).toHaveText(SAMPLE_SUBTITLE);
  });

  test('sample load normalizes layer numbering in the layers panel', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      loadSampleIntoCurrentDraft();
    });
    await page.locator('#layers-toggle-btn').click();

    const panelText = await page.locator('#layers-panel-body').textContent();
    expect(panelText).not.toContain('Layer 100');
    expect(panelText).not.toContain('Layer 200');
    expect(panelText).toContain('Layer 1');
  });

  test('can create a connection by dragging between node ports', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => state.arrows[0].from)).toBe(fromId);
    await expect.poll(async () => page.evaluate(() => state.arrows[0].to)).toBe(toId);
  });

  test('sample arrow labels remain selectable inside the boundary area', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      loadSampleIntoCurrentDraft();
    });

    await page.locator('.arrow-object text', { hasText: 'Engineering sync' }).click();
    await expect.poll(async () => page.evaluate(() => selectedArrow)).toBe('a4');
  });

  test('context toolbar appears for selected connection and can move it forward', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 520);
    await addNode(page, 'external', 1160, 520);
    await addNode(page, 'internal', 760, 820);
    await addNode(page, 'external', 1160, 820);
    const [topLeftId, topRightId, bottomLeftId, bottomRightId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${topLeftId} .conn-point[data-pos="e"]`,
      `#node-${bottomRightId} .conn-point[data-pos="w"]`
    );
    await dragBetween(
      page,
      `#node-${bottomLeftId} .conn-point[data-pos="e"]`,
      `#node-${topRightId} .conn-point[data-pos="w"]`
    );

    const [firstArrowId, secondArrowId] = await page.evaluate(() => state.arrows.map(arrow => arrow.id));
    await page.evaluate(id => selectArrow(id), firstArrowId);

    await expect(page.locator('#context-toolbar')).toHaveClass(/visible/);
    await expect(page.locator('#context-toolbar')).toContainText('Forward');
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="Move forward"]')?.click();
    });

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.arrows.find(arrow => arrow.id === id)?.z ?? null);
    }, [firstArrowId, secondArrowId])).toEqual([2, 1]);
  });

  test('context toolbar more menu can move a connection to front and back', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 520);
    await addNode(page, 'external', 1160, 520);
    await addNode(page, 'internal', 760, 820);
    await addNode(page, 'external', 1160, 820);
    const [topLeftId, topRightId, bottomLeftId, bottomRightId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${topLeftId} .conn-point[data-pos="e"]`,
      `#node-${bottomRightId} .conn-point[data-pos="w"]`
    );
    await dragBetween(
      page,
      `#node-${bottomLeftId} .conn-point[data-pos="e"]`,
      `#node-${topRightId} .conn-point[data-pos="w"]`
    );

    const [firstArrowId, secondArrowId] = await page.evaluate(() => state.arrows.map(arrow => arrow.id));

    await page.evaluate(id => selectArrow(id), firstArrowId);
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="More actions"]')?.click();
      [...document.querySelectorAll('#context-toolbar .context-toolbar-menu-item')]
        .find(btn => btn.textContent.trim() === 'To front')?.click();
    });
    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.arrows.find(arrow => arrow.id === id)?.z ?? null);
    }, [firstArrowId, secondArrowId])).toEqual([2, 1]);

    await page.evaluate(id => selectArrow(id), secondArrowId);
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="More actions"]')?.click();
      [...document.querySelectorAll('#context-toolbar .context-toolbar-menu-item')]
        .find(btn => btn.textContent.trim() === 'To back')?.click();
    });
    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.arrows.find(arrow => arrow.id === id)?.z ?? null);
    }, [firstArrowId, secondArrowId])).toEqual([2, 1]);
  });

  test('connection layer controls reorder connectors and persist after reload', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 520);
    await addNode(page, 'external', 1160, 520);
    await addNode(page, 'internal', 760, 820);
    await addNode(page, 'external', 1160, 820);
    const [topLeftId, topRightId, bottomLeftId, bottomRightId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${topLeftId} .conn-point[data-pos="e"]`,
      `#node-${bottomRightId} .conn-point[data-pos="w"]`
    );
    await dragBetween(
      page,
      `#node-${bottomLeftId} .conn-point[data-pos="e"]`,
      `#node-${topRightId} .conn-point[data-pos="w"]`
    );

    const [firstArrowId, secondArrowId] = await page.evaluate(() => state.arrows.map(arrow => arrow.id));

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.arrows.find(arrow => arrow.id === id)?.z ?? null);
    }, [firstArrowId, secondArrowId])).toEqual([1, 2]);

    await page.evaluate(id => selectArrow(id), firstArrowId);
    await page.getByRole('button', { name: 'To front' }).click();

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.arrows.find(arrow => arrow.id === id)?.z ?? null);
    }, [firstArrowId, secondArrowId])).toEqual([2, 1]);

    await page.reload();

    await expect.poll(async () => page.evaluate(ids => {
      return ids.map(id => state.arrows.find(arrow => arrow.id === id)?.z ?? null);
    }, [firstArrowId, secondArrowId])).toEqual([2, 1]);
  });

  test('new connection drag shows the target node tooltip', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    await page.evaluate(id => {
      const node = state.nodes.find(n => n.id === id);
      if (!node) return;
      node.title = 'Receiving System';
      render();
    }, toId);

    const fromBox = await page.locator(`#node-${fromId} .conn-point[data-pos="e"]`).boundingBox();
    const toBox = await page.locator(`#node-${toId} .conn-point[data-pos="w"]`).boundingBox();

    if (!fromBox || !toBox) {
      throw new Error('Could not resolve connection tooltip endpoints');
    }

    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 12 });

    await expect(page.locator('#connect-tooltip')).toHaveClass(/visible/);
    await expect(page.locator('#connect-tooltip')).toContainText('Receiving System');

    await page.mouse.up();
  });

  test('palette default connection type applies to new connections', async ({ page }) => {
    await bootFresh(page);

    await page.locator('#next-line-style-orthogonal').click();
    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${toId} .conn-point[data-pos="w"]`
    );

    await expect.poll(async () => page.evaluate(() => state.arrows[0].lineStyle || 'curved')).toBe('orthogonal');
  });

  test('new connection preview follows the selected default connection type', async ({ page }) => {
    await bootFresh(page);

    await page.locator('#next-line-style-orthogonal').click();
    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    const fromBox = await page.locator(`#node-${fromId} .conn-point[data-pos="e"]`).boundingBox();
    const toBox = await page.locator(`#node-${toId} .conn-point[data-pos="w"]`).boundingBox();

    if (!fromBox || !toBox) {
      throw new Error('Could not resolve new connection preview elements');
    }

    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 8 });

    const previewPath = await page.evaluate(() => wireTempPath?.getAttribute('d') || '');
    expect(previewPath).toContain(' L');
    expect(previewPath.includes(' C')).toBe(false);

    await page.mouse.up();
  });

  test('quick edit affordance is suppressed while dragging a connection', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    const [fromId, toId] = await getNodeIds(page);

    const fromBox = await page.locator(`#node-${fromId} .conn-point[data-pos="e"]`).boundingBox();
    const targetBox = await page.locator(`#node-${toId}`).boundingBox();

    if (!fromBox || !targetBox) {
      throw new Error('Could not resolve connection drag nodes');
    }

    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 8 });

    await expect.poll(async () => page.evaluate(() => document.body.classList.contains('connecting'))).toBe(true);
    await expect.poll(async () => page.evaluate(() => document.getElementById('context-toolbar')?.classList.contains('visible'))).toBe(false);

    await page.mouse.up();
  });

  test('newly created connection can be adjusted immediately without reselecting', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 620);
    await addNode(page, 'external', 1080, 620);
    await addNode(page, 'internal', 1360, 620);
    const [fromId, firstTargetId, secondTargetId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${firstTargetId} .conn-point[data-pos="w"]`
    );

    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => selectedArrow)).toBe(
      await page.evaluate(() => state.arrows[0].id)
    );
    await expect(page.locator('.arrow-endpoint-handle')).toHaveCount(2);

    const handles = page.locator('.arrow-endpoint-handle .hit');
    const handleBox = await handles.nth(1).boundingBox();
    const targetBox = await page.locator(`#node-${secondTargetId} .conn-point[data-pos="w"]`).boundingBox();

    if (!handleBox || !targetBox) {
      throw new Error('Could not resolve immediate endpoint drag elements');
    }

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 });
    await page.mouse.up();

    await expect.poll(async () => page.evaluate(() => state.arrows[0].to)).toBe(secondTargetId);
  });

  test('can move an arrow endpoint to a different node', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 620);
    await addNode(page, 'external', 1080, 620);
    await addNode(page, 'internal', 1360, 620);
    const [fromId, firstTargetId, secondTargetId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${firstTargetId} .conn-point[data-pos="w"]`
    );

    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);

    await page.evaluate(() => {
      selectArrow(state.arrows[0].id);
    });
    await expect(page.locator('.arrow-endpoint-handle')).toHaveCount(2);

    const handles = page.locator('.arrow-endpoint-handle .hit');
    const handleBox = await handles.nth(1).boundingBox();
    const targetBox = await page.locator(`#node-${secondTargetId} .conn-point[data-pos="w"]`).boundingBox();

    if (!handleBox || !targetBox) {
      throw new Error('Could not resolve endpoint drag elements');
    }

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 });
    await page.mouse.up();

    await expect.poll(async () => page.evaluate(() => state.arrows[0].to)).toBe(secondTargetId);
  });

  test('endpoint drag shows the target node tooltip', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 620);
    await addNode(page, 'external', 1080, 620);
    await addNode(page, 'internal', 1360, 620);
    const [fromId, firstTargetId, secondTargetId] = await getNodeIds(page);

    await page.evaluate(id => {
      const node = state.nodes.find(n => n.id === id);
      if (!node) return;
      node.title = 'Fallback Target';
      render();
    }, secondTargetId);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${firstTargetId} .conn-point[data-pos="w"]`
    );

    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);

    await page.evaluate(() => {
      selectArrow(state.arrows[0].id);
    });

    const handleBox = await page.locator('.arrow-endpoint-handle .hit').nth(1).boundingBox();
    const targetBox = await page.locator(`#node-${secondTargetId} .conn-point[data-pos="w"]`).boundingBox();

    if (!handleBox || !targetBox) {
      throw new Error('Could not resolve endpoint tooltip elements');
    }

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 });

    await expect(page.locator('#connect-tooltip')).toHaveClass(/visible/);
    await expect(page.locator('#connect-tooltip')).toContainText('Fallback Target');

    await page.mouse.up();
  });

  test('arrow stroke pattern presets update the rendered connector', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(
      page,
      '.node.internal .conn-point[data-pos="e"]',
      '.node.external .conn-point[data-pos="w"]'
    );

    await page.evaluate(() => selectArrow(state.arrows[0].id));
    await page.getByRole('button', { name: 'Dot', exact: true }).click();

    await expect.poll(async () => page.evaluate(() => state.arrows[0].strokeStyle)).toBe('dotted');
    await expect.poll(async () => page.evaluate(() => {
      return [...document.querySelectorAll('.arrow-object .arrow-path')]
        .map(p => p.getAttribute('stroke-dasharray'))
        .find(Boolean) || null;
    })).toBe('1.5 4');
  });

  test('selected arrow keeps its connector color visible while editing', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(
      page,
      '.node.internal .conn-point[data-pos="e"]',
      '.node.external .conn-point[data-pos="w"]'
    );

    await page.evaluate(() => {
      selectArrow(state.arrows[0].id);
      state.arrows[0].color = '#0088cc';
      renderArrows();
    });

    await expect.poll(async () => page.evaluate(() => {
      return [...document.querySelectorAll('.arrow-object .arrow-path')]
        .map(p => p.getAttribute('stroke'))
        .filter(Boolean);
    })).toContain('#0088cc');
  });

  test('boundary only snaps new connections near its edge', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 560, 620);
    await addNode(page, 'boundary', 820, 520);
    await addNode(page, 'external', 1240, 620);
    const [fromId, boundaryId] = await getNodeIds(page);

    const fromBox = await page.locator(`#node-${fromId} .conn-point[data-pos="e"]`).boundingBox();
    const boundaryBox = await page.locator(`#node-${boundaryId}`).boundingBox();

    if (!fromBox || !boundaryBox) {
      throw new Error('Could not resolve connection source or boundary target');
    }

    const startX = fromBox.x + fromBox.width / 2;
    const startY = fromBox.y + fromBox.height / 2;
    const centerX = boundaryBox.x + boundaryBox.width / 2;
    const centerY = boundaryBox.y + boundaryBox.height / 2;
    const nearLeftEdgeX = boundaryBox.x + 10;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(centerX, centerY, { steps: 14 });

    await expect.poll(async () => page.evaluate(() => wireTargetId)).toBe(null);

    await page.mouse.move(nearLeftEdgeX, centerY, { steps: 8 });

    await expect.poll(async () => page.evaluate(() => wireTargetId)).toBe(boundaryId);
    await expect(page.locator(`#node-${boundaryId}`)).toHaveClass(/connect-target/);

    await page.mouse.up();

    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => state.arrows[0].to)).toBe(boundaryId);
    await expect.poll(async () => page.evaluate(() => state.arrows[0].toOffset !== null)).toBe(true);
  });

  test('normal nodes can use flexible edge snap when dragging near an edge', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 560, 620);
    await addNode(page, 'external', 900, 520);
    const [fromId, targetId] = await getNodeIds(page);

    const fromBox = await page.locator(`#node-${fromId} .conn-point[data-pos="e"]`).boundingBox();
    const targetBox = await page.locator(`#node-${targetId}`).boundingBox();

    if (!fromBox || !targetBox) {
      throw new Error('Could not resolve normal-node flexible edge snap elements');
    }

    const startX = fromBox.x + fromBox.width / 2;
    const startY = fromBox.y + fromBox.height / 2;
    const nearLeftEdgeX = targetBox.x + 10;
    const edgeY = targetBox.y + targetBox.height * 0.34;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(nearLeftEdgeX, edgeY, { steps: 12 });
    await page.mouse.up();

    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => state.arrows[0].to)).toBe(targetId);
    await expect.poll(async () => page.evaluate(() => state.arrows[0].toOffset !== null)).toBe(true);
  });

  test('can open the node detail modal from a node', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 640);
    const [nodeId] = await getNodeIds(page);

    await page.locator(`#node-${nodeId}`).dblclick();

    await expect(page.locator('#node-modal-overlay')).toHaveClass(/open/);
    await expect(page.locator('#nm-title-input')).toBeVisible();
    await expect(page.locator('#nm-panel-overview')).toHaveClass(/active/);
  });

  test('node detail modal shows linked diagram info in its own tab', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 640);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      if (!node) return;
      node.title = 'Payments service';
      render();
      createLinkedDiagramForNode(id);
      navigateToDiagram(ensureDiagramDocument().rootDiagramId);
    }, nodeId);

    await page.locator(`#node-${nodeId}`).dblclick();
    await expect(page.locator('#node-modal-overlay')).toHaveClass(/open/);

    await page.locator('#nm-tabs .nm-tab[data-tab="diagram"]').click();

    await expect(page.locator('#nm-panel-diagram')).toHaveClass(/active/);
    await expect(page.locator('#nm-panel-diagram')).toContainText('Payments service');
    await expect(page.locator('#nm-panel-diagram')).toContainText('Linked diagram details');
    await expect(page.locator('#nm-panel-diagram').getByRole('button', { name: 'Open linked diagram' })).toBeVisible();
  });

  test('can quick edit node title and subtitle directly on the canvas', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 640);
    const [nodeId] = await getNodeIds(page);

    await page.locator(`#node-${nodeId}`).click();
    await page.evaluate(() => {
document.querySelector('#context-toolbar button[title="Rename title and description"]')?.click();
    });

    await expect(page.locator('.node-quick-edit-panel')).toBeVisible();
    await page.locator('.node-quick-edit-field.title').fill('Order Hub');
    await page.locator('.node-quick-edit-field.subtitle').fill('Planning and orchestration');
    await page.locator('.node-quick-edit-field.subtitle').press('Enter');

    await expect(page.locator('.node-quick-edit-panel')).toHaveCount(0);
    await expect(page.locator(`#node-${nodeId} .node-title`)).toHaveText('Order Hub');
    await expect(page.locator(`#node-${nodeId} .node-subtitle`)).toHaveText('Planning and orchestration');
  });

  test('quick edit closes on escape and outside click', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 640);
    const [nodeId] = await getNodeIds(page);

    await page.locator(`#node-${nodeId}`).click();
    await page.evaluate(() => {
document.querySelector('#context-toolbar button[title="Rename title and description"]')?.click();
    });
    await expect(page.locator('.node-quick-edit-panel')).toBeVisible();
    await page.locator('.node-quick-edit-field.title').press('Escape');
    await expect(page.locator('.node-quick-edit-panel')).toHaveCount(0);

    await page.evaluate(() => {
document.querySelector('#context-toolbar button[title="Rename title and description"]')?.click();
    });
    await expect(page.locator('.node-quick-edit-panel')).toBeVisible();
    await page.locator('#topbar').click({ position: { x: 20, y: 20 } });
    await expect(page.locator('.node-quick-edit-panel')).toHaveCount(0);
  });


  test('theme preset survives reload', async ({ page }) => {
    await bootFresh(page);

    const beforeBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    );

    await page.locator('#theme-toggle-btn').click();
    await expect(page.locator('#theme-panel')).toHaveClass(/open/);
    await page.locator('.theme-preset-btn', { hasText: 'Midnight' }).click();

    const afterBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    );

    expect(afterBg).not.toBe(beforeBg);

    await page.reload();

    await expect.poll(async () => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    )).toBe(afterBg);
  });

  test('can export and import JSON through the file flow', async ({ page }, testInfo) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(
      page,
      '.node.internal .conn-point[data-pos="e"]',
      '.node.external .conn-point[data-pos="w"]'
    );

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => exportJSON()),
    ]);

    const downloadPath = await download.path();
    if (!downloadPath) {
      throw new Error('Playwright did not provide a download path for exported JSON');
    }

    const importedPath = testInfo.outputPath('conduit-export.json');
    fs.copyFileSync(downloadPath, importedPath);

    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.reload();

    await expect(page.locator('.node')).toHaveCount(0);
    await page.locator('#file-input').setInputFiles(importedPath);

    await expect(page.locator('.node')).toHaveCount(2);
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(1);
  });

  test('JSON export includes a multi-diagram document shell', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);

    const payload = await page.evaluate(() => getDiagramDocumentPayload());
    expect(payload.version).toBe(2);
    expect(payload.diagrams).toHaveLength(1);
    expect(payload.activeDiagramId).toBe(payload.diagrams[0].id);
    expect(payload.rootDiagramId).toBe(payload.diagrams[0].id);
    expect(payload.state.nodes).toHaveLength(1);
    expect(payload.diagrams[0].state.nodes).toHaveLength(1);
  });

  test('legacy JSON payloads migrate into a single-diagram document', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => {
      applyDiagramPayload({
        version: 1,
        title: 'Legacy Map',
        subtitle: 'Legacy subtitle',
        state: {
          nodes: [
            { id: 'legacy-node', type: 'internal', tag: 'LEG', title: 'Legacy Node', subtitle: '', x: 840, y: 620, w: 180, h: 100, functions: [] }
          ],
          arrows: [],
          canvasOrder: []
        }
      });
      render();
    });

    await expect(page.locator('#diagram-title-input')).toHaveValue('Legacy Map');
    await expect(page.locator('.node')).toHaveCount(1);
    await expect.poll(async () => page.evaluate(() => getDiagramDocumentPayload().diagrams.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => getDiagramDocumentPayload().diagrams[0].id)).toBe('diagram-main');
  });

  test('node action can create and open a blank linked diagram', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Service';
      render();
      selectNode(id);
    }, nodeId);

    await page.locator('#context-toolbar').getByRole('button', { name: 'More' }).click();
    await page.locator('#context-toolbar .context-toolbar-menu').getByRole('button', { name: 'Create Linked Diagram' }).click();

    await expect(page.locator('#diagram-title-input')).toHaveValue('Payments Service');
    await expect(page.locator('.node')).toHaveCount(0);
    await expect(page.locator('#diagram-nav')).toBeVisible();
    await expect(page.locator('#diagram-nav')).toContainText('Diagrams');
    await expect(page.locator('#diagram-breadcrumbs')).toContainText('Payments Service');

    const payload = await page.evaluate(() => getDiagramDocumentPayload());
    expect(payload.diagrams).toHaveLength(2);
    expect(payload.activeDiagramId).not.toBe(payload.rootDiagramId);
    const parent = payload.diagrams.find(diagram => diagram.id === payload.rootDiagramId);
    expect(parent.state.nodes[0].linkedDiagramId).toBe(payload.activeDiagramId);

    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue(BLANK_TITLE);
    await expect(page.locator('.node')).toHaveCount(1);
    await expect(page.locator('.node-diagram-link-badge')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open linked diagram: Payments Service' })).toHaveCount(1);

    await page.getByRole('button', { name: 'Open linked diagram: Payments Service' }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue('Payments Service');
    await page.locator('#diagram-breadcrumbs .diagram-crumb', { hasText: BLANK_TITLE }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue(BLANK_TITLE);
    await expect(page.getByRole('button', { name: 'Open linked diagram: Payments Service' })).toHaveCount(1);

    await page.evaluate(id => selectNode(id), nodeId);
    await page.getByRole('button', { name: 'Open linked diagram', exact: true }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue('Payments Service');
    await page.locator('#diagram-breadcrumbs .diagram-crumb', { hasText: BLANK_TITLE }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue(BLANK_TITLE);
    await expect(page.getByRole('button', { name: 'Open linked diagram: Payments Service' })).toHaveCount(1);
  });

  test('node action can link and unlink an existing diagram', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [firstId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Service';
      render();
      selectNode(id);
    }, firstId);
    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    await addNode(page, 'external', 1180, 620);
    const secondId = await page.evaluate(() => state.nodes[1].id);
    await page.evaluate(id => selectNode(id), secondId);

    await page.getByRole('button', { name: 'Link existing diagram' }).click();
    await expect(page.locator('#modal-title')).toHaveText('Link diagram');
    await page.locator('.diagram-link-option', { hasText: 'Payments Service' }).click();

    await expect.poll(async () => page.evaluate(id =>
      Boolean(state.nodes.find(node => node.id === id)?.linkedDiagramId)
    , secondId)).toBe(true);
    await expect(page.getByRole('button', { name: 'Open linked diagram', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Unlink diagram' }).click();
    await expect(page.locator('#modal-title')).toHaveText('Unlink diagram');
    await expect(page.locator('#modal-body')).toContainText('will be kept');
    await page.locator('#modal-btns button', { hasText: 'Unlink diagram' }).click();
    await expect.poll(async () => page.evaluate(id =>
      Boolean(state.nodes.find(node => node.id === id)?.linkedDiagramId)
    , secondId)).toBe(false);
    await expect(page.getByRole('button', { name: 'Link existing diagram' })).toBeVisible();
  });

  test('boundary nodes show the linked diagram chip and can open linked diagrams from canvas', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'boundary', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Boundary';
      render();
      selectNode(id);
    }, nodeId);

    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue('Payments Boundary');
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    await expect(page.getByRole('button', { name: 'Open linked diagram: Payments Boundary' })).toHaveCount(1);
    await page.getByRole('button', { name: 'Open linked diagram: Payments Boundary' }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue('Payments Boundary');
  });

  test('viewport pan and zoom persist after reload', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1280, 920);

    await page.evaluate(() => {
      scale = 0.72;
      panX = -240;
      panY = -180;
      applyTransform();
      saveToLocalStorage();
    });

    await page.reload();

    await expect.poll(async () => page.evaluate(() => ({
      scale,
      panX,
      panY
    }))).toEqual({
      scale: 0.72,
      panX: -240,
      panY: -180
    });
  });

  test('diagram manager can rename and delete linked diagrams', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Service';
      render();
      selectNode(id);
    }, nodeId);
    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await page.getByRole('button', { name: 'Back' }).click();

    await page.evaluate(() => openDiagramManager());
    await expect(page.locator('#modal-title')).toHaveText('Diagrams');
    await page.locator('.draft-row', { hasText: 'Payments Service' }).locator('.tb-btn', { hasText: 'Rename' }).click();
    await page.locator('#diagram-name-input').fill('Payments Deep Dive');
    await page.locator('#modal-btns button', { hasText: 'Save title' }).click();
    await expect(page.locator('.draft-row', { hasText: 'Payments Deep Dive' })).toBeVisible();

    await page.locator('.draft-row', { hasText: 'Payments Deep Dive' }).locator('.tb-btn.danger', { hasText: 'Delete' }).click();
    await page.locator('#modal-btns button', { hasText: 'Delete diagram' }).click();

    await expect.poll(async () => page.evaluate(() => getDiagramDocumentPayload().diagrams.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => state.nodes[0].linkedDiagramId || '')).toBe('');
  });

  test('diagram manager can set and persist the root diagram', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Service';
      render();
      selectNode(id);
    }, nodeId);
    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    await page.evaluate(() => openDiagramManager());
    const linkedRow = page.locator('.draft-row', { hasText: 'Payments Service' });
    await linkedRow.getByRole('button', { name: 'Set as root' }).click();

    await expect(linkedRow).toContainText('Root');
    await expect(page.locator('.draft-row', { hasText: BLANK_TITLE })).not.toContainText('Root');
    await expect.poll(async () => page.evaluate(() => getDiagramDocumentPayload().rootDiagramId)).not.toBe('diagram-main');

    await page.reload();
    await page.evaluate(() => openDiagramManager());
    await expect(page.locator('.draft-row', { hasText: 'Payments Service' })).toContainText('Root');
  });

  test('deleting a node with a linked diagram asks whether to keep or delete the diagram', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Service';
      render();
      selectNode(id);
    }, nodeId);
    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await page.getByRole('button', { name: 'Back' }).click();

    await page.evaluate(id => {
      selectNode(id);
      deleteSelected();
    }, nodeId);
    await expect(page.locator('#modal-title')).toHaveText('Delete linked node');
    await page.locator('#modal-btns button', { hasText: 'Delete node only' }).click();
    await expect.poll(async () => page.evaluate(() => getDiagramDocumentPayload().diagrams.length)).toBe(2);
    await expect(page.locator('.node')).toHaveCount(0);

    await addNode(page, 'internal', 920, 660);
    const [replacementId] = await getNodeIds(page);
    const childId = await page.evaluate(() => getDiagramDocumentPayload().diagrams.find(diagram => diagram.id !== getDiagramDocumentPayload().rootDiagramId).id);
    await page.evaluate(({ replacementId, childId }) => {
      state.nodes.find(node => node.id === replacementId).linkedDiagramId = childId;
      render();
      selectNode(replacementId);
    }, { replacementId, childId });

    await page.evaluate(() => deleteSelected());
    await expect(page.locator('#modal-title')).toHaveText('Delete linked node');
    await page.locator('#modal-btns button', { hasText: 'Delete node and diagram' }).click();
    await expect.poll(async () => page.evaluate(() => getDiagramDocumentPayload().diagrams.length)).toBe(1);
    await expect(page.locator('.node')).toHaveCount(0);
  });

  test('current diagram JSON export strips links to non-exported diagrams', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Service';
      render();
      selectNode(id);
    }, nodeId);
    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await page.getByRole('button', { name: 'Back' }).click();

    const payload = await page.evaluate(() => getDiagramDocumentPayload({ currentOnly: true }));
    expect(payload.diagrams).toHaveLength(1);
    expect(payload.activeDiagramId).toBe(payload.rootDiagramId);
    expect(payload.diagrams[0].state.nodes[0].linkedDiagramId).toBeUndefined();
  });

  test('file menu uses explicit draft and diagram export wording', async ({ page }) => {
    await bootFresh(page);

    await page.locator('#file-dropdown .dropdown-trigger').click();
    await expect(page.locator('#file-dropdown .tb-dropdown-menu')).toContainText('Import & Export');
    await expect(page.locator('#file-dropdown .tb-dropdown-item', { hasText: 'Export full draft JSON' })).toBeVisible();
    await expect(page.locator('#file-dropdown .tb-dropdown-item', { hasText: 'Export current diagram JSON' })).toBeVisible();
    await expect(page.locator('#file-dropdown .tb-dropdown-item', { hasText: 'Export full draft HTML' })).toBeVisible();
  });

  test('HTML export opens on the root diagram when editing a linked child diagram', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Root Gateway';
      render();
      selectNode(id);
    }, nodeId);
    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await expect(page.locator('#diagram-title-input')).toHaveValue('Root Gateway');
    await expect(page.locator('.node')).toHaveCount(0);

    const result = await page.evaluate(() => {
      const exportResult = buildExportHTML({ showLegend: false, showGrid: false });
      return {
        title: exportResult.title,
        hasRootNode: exportResult.html.includes('Root Gateway'),
        activeCanvasNodeCount: state.nodes.length
      };
    });
    expect(result.title).toBe(BLANK_TITLE);
    expect(result.hasRootNode).toBe(true);
    expect(result.activeCanvasNodeCount).toBe(0);
  });

  test('HTML export respects the selected root diagram after manager changes', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);
    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Payments Service';
      render();
      selectNode(id);
    }, nodeId);
    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await page.evaluate(() => openDiagramManager());
    await page.locator('.draft-row', { hasText: 'Payments Service' }).getByRole('button', { name: 'Set as root' }).click();

    const result = await page.evaluate(() => {
      const exportResult = buildExportHTML({ showLegend: false, showGrid: false });
      return {
        title: exportResult.title,
        hasChildTitle: exportResult.html.includes('Payments Service')
      };
    });

    expect(result.title).toBe('Payments Service');
    expect(result.hasChildTitle).toBe(true);
  });

  test('exported HTML can navigate linked diagrams and keep detail separate', async ({ page }) => {
    await bootFresh(page);

    await page.locator('#diagram-title-input').fill('System Overview');
    await page.locator('#diagram-subtitle-input').fill('Root export map');
    await addNode(page, 'internal', 860, 620);
    const [nodeId] = await getNodeIds(page);

    await page.evaluate(id => {
      const node = state.nodes.find(item => item.id === id);
      node.title = 'Root Gateway';
      node.notes = 'Gateway notes';
      render();
      selectNode(id);
    }, nodeId);

    await page.getByRole('button', { name: 'Create linked diagram' }).click();
    await page.locator('#diagram-title-input').fill('Gateway drilldown');
    await addNode(page, 'internal', 1040, 620);
    await page.evaluate(() => {
      if (state.nodes[0]) state.nodes[0].title = 'Child worker';
      render();
    });
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    const html = await page.evaluate(() => buildExportHTML({ showLegend: false, showGrid: false }).html);
    const exportedPage = await page.context().newPage();
    await exportedPage.setContent(html, { waitUntil: 'load' });

    await expect(exportedPage.locator('#export-title')).toHaveText('System Overview');
    await expect(exportedPage.locator('#export-diagram-nav')).toContainText('Diagrams');
    await expect(exportedPage.getByRole('button', { name: 'Diagrams' })).toBeVisible();
    await expect(exportedPage.getByRole('button', { name: /More detail/i })).toBeVisible();
    await expect(exportedPage.locator('#help-hud')).toContainText('Diagrams');

    await exportedPage.getByRole('button', { name: /More detail/i }).click();
    await expect(exportedPage.locator('#detail-panel')).toHaveClass(/open/);
    await expect(exportedPage.locator('#export-title')).toHaveText('System Overview');
    await exportedPage.locator('#dp-close').click();

    await exportedPage.getByRole('button', { name: 'Diagrams' }).click();
    await expect(exportedPage.locator('#export-diagram-menu')).toBeVisible();
    await expect(exportedPage.locator('#export-diagram-menu .export-diagram-menu-item', { hasText: 'System Overview' })).toContainText('Root');
    await expect(exportedPage.locator('#export-diagram-menu .export-diagram-menu-item', { hasText: 'System Overview' })).toContainText('Current');
    await exportedPage.locator('#export-diagram-menu .export-diagram-menu-item', { hasText: 'Gateway drilldown' }).click();
    await expect(exportedPage.locator('#export-title')).toHaveText('Gateway drilldown');
    await exportedPage.locator('#export-nav-back').click();
    await expect(exportedPage.locator('#export-title')).toHaveText('System Overview');

    await exportedPage.locator('.linked-diagram-chip').click();
    await expect(exportedPage.locator('#export-title')).toHaveText('Gateway drilldown');
    await expect(exportedPage.locator('.node')).toContainText('Child worker');
    await expect(exportedPage.locator('#export-breadcrumbs')).toContainText('System Overview');

    await exportedPage.locator('#export-breadcrumbs .export-crumb', { hasText: 'System Overview' }).click();
    await expect(exportedPage.locator('#export-title')).toHaveText('System Overview');

    await exportedPage.getByRole('button', { name: 'Diagrams' }).click();
    await expect(exportedPage.locator('#export-diagram-menu')).toBeVisible();
    await expect(exportedPage.locator('#export-diagram-menu .export-diagram-menu-item', { hasText: 'System Overview' })).toContainText('Current');
    await exportedPage.keyboard.press('Escape');
    await expect(exportedPage.locator('#export-diagram-menu')).toBeHidden();

    await exportedPage.close();
  });

  test('dense graph fixture loads and stays interactive', async ({ page }) => {
    await bootFresh(page);

    await seedDenseDiagram(page, { nodeCount: 11, connectionCount: 108 });

    await expect(page.locator('.node')).toHaveCount(11);
    await expect.poll(async () => page.evaluate(() => state.arrows.length)).toBe(108);

    await page.locator('#layers-toggle-btn').click();
    await page.locator('.node').first().click();
    await expect(page.locator('#context-toolbar')).toHaveClass(/visible/);
    await expect(page.locator('#layers-panel .layers-row')).toHaveCount(119);
  });

  test('function editor updates the node function list', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 620);
    const [nodeId] = await getNodeIds(page);

    await page.evaluate(id => openFnModal(id), nodeId);
    await expect(page.locator('#fn-modal-overlay')).toHaveClass(/open/);

    await page.locator('#fn-list-add button').click();
    await page.locator('#fn-detail-pane .fn-form-input').first().fill('Plan orders');
    await page.locator('.io-add-input.input-focus').fill('Sales order');
    await page.locator('.io-add-input.input-focus').press('Enter');
    await page.locator('.io-add-input.output-focus').fill('Work order');
    await page.locator('.io-add-input.output-focus').press('Enter');
    await page.locator('#fn-modal-footer .tb-btn').click();

    await expect.poll(async () => page.evaluate(() => state.nodes[0].functions.length)).toBe(1);
    await expect.poll(async () => page.evaluate(() => state.nodes[0].functions[0].name)).toBe('Plan orders');
    await expect(page.locator(`#node-${nodeId} .node-functions`)).toContainText('Plan orders');
  });

  test('draft manager can create rename duplicate switch and delete drafts', async ({ page }) => {
    await bootFresh(page);

    await page.evaluate(() => openDraftManager());
    await expect(page.locator('#modal-title')).toHaveText('Drafts');
    await page.locator('#modal-btns button', { hasText: 'New draft' }).click();
    await page.locator('#draft-name-input').fill('Alpha Draft');
    await page.locator('#modal-btns button', { hasText: 'Create draft' }).click();
    await expect(page.locator('#active-draft-chip')).toContainText('Alpha Draft');

    await page.evaluate(() => openDraftManager());
    await page.locator('.draft-row .tb-btn', { hasText: 'Rename' }).first().click();
    await page.locator('#draft-name-input').fill('Alpha Renamed');
    await page.locator('#modal-btns button', { hasText: 'Save name' }).click();
    await expect(page.locator('#active-draft-chip')).toContainText('Alpha Renamed');

    await page.evaluate(() => openDraftManager());
    await page.locator('.draft-row .tb-btn', { hasText: 'Duplicate' }).first().click();

    await page.evaluate(() => openDraftManager());
    await expect(page.locator('.draft-row')).toHaveCount(3);
    const activeBeforeSwitch = await page.locator('#active-draft-chip').textContent();
    await page.locator('.draft-row .tb-btn', { hasText: 'Open' }).first().click();
    await expect(page.locator('#active-draft-chip')).not.toHaveText(activeBeforeSwitch || '');

    await page.evaluate(() => openDraftManager());
    await page.locator('.draft-row .tb-btn.danger', { hasText: 'Delete' }).last().click();
    await page.locator('#modal-btns button', { hasText: 'Delete draft' }).click();

    await page.evaluate(() => openDraftManager());
    await expect(page.locator('.draft-row')).toHaveCount(2);
  });

  test('clear canvas confirmation can cancel and confirm', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await expect(page.locator('.node')).toHaveCount(1);

    await page.evaluate(() => confirmClearCanvas());
    await expect(page.locator('#modal-title')).toHaveText('Clear canvas');
    await page.locator('#modal-btns button', { hasText: 'Cancel' }).click();
    await expect(page.locator('.node')).toHaveCount(1);

    await page.evaluate(() => confirmClearCanvas());
    await page.locator('#modal-btns button', { hasText: /Clear/i }).click();
    await expect(page.locator('.node')).toHaveCount(0);
  });

  test('inline arrow label editor supports enter escape and blur', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(
      page,
      '.node.internal .conn-point[data-pos="e"]',
      '.node.external .conn-point[data-pos="w"]'
    );
    await page.evaluate(() => {
      state.arrows[0].label = 'Original label';
      renderArrows();
    });

    await page.locator('.arrow-object text', { hasText: 'Original label' }).dblclick();
    const editor = page.locator('#inline-label-editor textarea');
    await expect(editor).toBeVisible();
    await editor.fill('Committed label');
    await editor.press('Enter');
    await expect(page.locator('#inline-label-editor')).toHaveCount(0);
    await expect.poll(async () => page.evaluate(() => state.arrows[0].label)).toBe('Committed label');

    await page.locator('.arrow-object text', { hasText: 'Committed label' }).dblclick();
    await editor.fill('Cancelled label');
    await editor.press('Escape');
    await expect.poll(async () => page.evaluate(() => state.arrows[0].label)).toBe('Committed label');

    await page.locator('.arrow-object text', { hasText: 'Committed label' }).dblclick();
    await editor.fill('Blur saved label');
    await editor.evaluate(el => el.blur());
    await expect.poll(async () => page.evaluate(() => state.arrows[0].label)).toBe('Blur saved label');
  });

  test('custom theme hex edit survives reload', async ({ page }) => {
    await bootFresh(page);

    await page.locator('#theme-toggle-btn').click();
    const hexInput = page.locator('.theme-hex[data-var="--bg"]');
    await hexInput.fill('#123456');
    await hexInput.blur();

    await expect.poll(async () => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    )).toBe('#123456');

    await page.reload();

    await expect.poll(async () => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    )).toBe('#123456');
  });

  test('custom theme preset can be reselected after switching to another preset', async ({ page }) => {
    await bootFresh(page);

    await page.locator('#theme-toggle-btn').click();

    const customBtn = page.locator('.theme-preset-btn', { hasText: 'Custom' });
    await expect(customBtn).toBeDisabled();

    const bgHexInput = page.locator('.theme-hex[data-var="--bg"]');
    await bgHexInput.fill('#123456');
    await bgHexInput.blur();

    await expect(customBtn).toBeEnabled();
    await expect(customBtn).toHaveClass(/active/);

    const customBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    );
    expect(customBg).toBe('#123456');

    await page.locator('.theme-preset-btn', { hasText: 'Midnight' }).click();
    await expect(customBtn).not.toHaveClass(/active/);

    const midnightBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    );
    expect(midnightBg).not.toBe(customBg);

    await customBtn.click();
    await expect(customBtn).toHaveClass(/active/);

    await expect.poll(async () => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    )).toBe(customBg);
  });

  test('exported HTML renders core exported content', async ({ page }, testInfo) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(
      page,
      '.node.internal .conn-point[data-pos="e"]',
      '.node.external .conn-point[data-pos="w"]'
    );

    await page.evaluate(() => exportHTML());
    await expect(page.locator('#export-modal-overlay')).toHaveClass(/open/);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.export-download-btn').click(),
    ]);

    const downloadPath = await download.path();
    if (!downloadPath) {
      throw new Error('Playwright did not provide a download path for exported HTML');
    }

    const htmlPath = testInfo.outputPath('conduit-export.html');
    fs.copyFileSync(downloadPath, htmlPath);
    const html = fs.readFileSync(htmlPath, 'utf8');

    const exportedPage = await page.context().newPage();
    await exportedPage.setContent(html, { waitUntil: 'load' });

    await expect(exportedPage.locator('#export-header h1')).toContainText(BLANK_TITLE);
    await expect(exportedPage.locator('.node')).toHaveCount(2);
    await expect(exportedPage.locator('#zoom-hud')).toBeVisible();
    await expect(exportedPage.locator('#legend-wrap')).toBeVisible();

    const zoomLabel = exportedPage.locator('#zoom-label');
    const initialZoom = await zoomLabel.innerText();
    await exportedPage.getByRole('button', { name: '−', exact: true }).click();
    await expect(zoomLabel).not.toHaveText(initialZoom);
    await expect(exportedPage.locator('#canvas-root')).toHaveCSS('will-change', 'auto');

    await exportedPage.close();
  });

  test('keyboard shortcuts support copy paste delete and undo', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 900, 620);
    await page.locator('.node').click();
    await page.locator('body').press('Control+c');
    await page.locator('body').press('Control+v');
    await expect(page.locator('.node')).toHaveCount(2);

    await page.locator('body').press('Delete');
    await expect(page.locator('.node')).toHaveCount(1);

    await page.locator('body').press('Control+z');
    await expect(page.locator('.node')).toHaveCount(2);
  });

  test('imported hostile text renders literally in app surfaces', async ({ page }, testInfo) => {
    await bootFresh(page);

    const payload = {
      version: 1,
      title: '<script>alert("title")</script>',
      subtitle: '<img src=x onerror=alert("sub")>',
      state: {
        nodes: [
          {
            id: 'node_<script>',
            type: 'internal',
            tag: '<b>TAG</b>',
            title: '<img src=x onerror=alert("node")>',
            subtitle: '<svg onload=alert("subtitle")>',
            notes: '<script>alert("notes")</script>',
            x: 860, y: 620, w: 200, h: 110,
            functions: [{ name: '<b>Fn</b>', inputs: ['<i>IN</i>'], outputs: ['<i>OUT</i>'], description: '<script>x</script>' }]
          },
          { id: 'node_b', type: 'external', tag: 'EXT', title: 'Other node', subtitle: '', x: 1180, y: 620, w: 200, h: 110, functions: [] }
        ],
        arrows: [
          { id: 'a1', from: 'node_<script>', to: 'node_b', fromPos: 'e', toPos: 'w', direction: 'directed', label: '<img src=x onerror=alert("label")>', labelOffsetX: 0, labelOffsetY: 0, color: '', dash: false, bend: 0 }
        ]
      }
    };

    const importPath = testInfo.outputPath('hostile-import.json');
    fs.writeFileSync(importPath, JSON.stringify(payload, null, 2), 'utf8');

    await page.locator('#file-input').setInputFiles(importPath);

    await expect(page.locator('.node')).toHaveCount(2);
    await expect(page.locator('#diagram-title-input')).toHaveValue(payload.title);
    await expect(page.locator('#diagram-subtitle-input')).toHaveValue(payload.subtitle);
    await expect(page.locator('.node.internal .node-title').first()).toHaveText(payload.state.nodes[0].title);
    await expect(page.locator('.arrow-object text')).toHaveText(payload.state.arrows[0].label);
    await expect(page.locator('#canvas-wrap script')).toHaveCount(0);
    await expect(page.locator('#canvas-wrap img')).toHaveCount(0);

    await page.locator('.node.internal').first().dblclick();
    await expect(page.locator('#nm-title-input')).toHaveValue(payload.state.nodes[0].title);
    await expect(page.locator('#nm-notes-area')).toHaveValue(payload.state.nodes[0].notes);

    await page.locator('#nm-close').click();
    await page.locator('.node.internal').first().click();
    await page.evaluate(() => {
      document.querySelector('#context-toolbar button[title="Quick connect to another node"]')?.click();
    });
    await expect(page.locator('#quick-connect-banner')).toContainText('Quick connect');
  });

  test('invalid JSON import shows the canvas danger banner', async ({ page }, testInfo) => {
    await bootFresh(page);

    const importPath = testInfo.outputPath('invalid-import.json');
    fs.writeFileSync(importPath, '{"version":1,"state":', 'utf8');

    const dangerColor = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--danger').trim()
    );

    await page.locator('#file-input').setInputFiles(importPath);

    await expect(page.locator('#canvas-notice-banner')).toHaveClass(/active/);
    await expect(page.locator('#canvas-notice-banner')).toContainText('Import failed');
    await expect.poll(async () => page.locator('#canvas-notice-banner').evaluate(el => getComputedStyle(el).backgroundColor)).toBe(
      await page.evaluate(color => {
        const probe = document.createElement('div');
        probe.style.backgroundColor = color;
        document.body.appendChild(probe);
        const resolved = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return resolved;
      }, dangerColor)
    );
  });

  test('exported HTML escapes hostile text literally', async ({ page }, testInfo) => {
    await bootFresh(page);

    await page.evaluate(() => {
      state = {
        nodes: [
          { id: 'n1', type: 'internal', tag: '<b>tag</b>', title: '<script>alert("x")</script>', subtitle: '<img src=x onerror=alert(1)>', x: 860, y: 620, w: 200, h: 110, functions: [{ name: '<b>Fn</b>', inputs: ['<i>IN</i>'], outputs: ['<i>OUT</i>'], hidden: false }] },
          { id: 'n2', type: 'external', tag: 'EXT', title: 'Target', subtitle: '', x: 1180, y: 620, w: 200, h: 110, functions: [] }
        ],
        arrows: [
          { id: 'a1', from: 'n1', to: 'n2', fromPos: 'e', toPos: 'w', direction: 'directed', label: '<svg onload=alert(1)>', labelOffsetX: 0, labelOffsetY: 0, color: '', dash: false, bend: 0 }
        ]
      };
      render();
    });

    await page.evaluate(() => exportHTML());
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.export-download-btn').click(),
    ]);
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error('No exported HTML download path');
    const htmlPath = testInfo.outputPath('escaped-export.html');
    fs.copyFileSync(downloadPath, htmlPath);
    const html = fs.readFileSync(htmlPath, 'utf8');

    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;svg onload=alert(1)&gt;');
    expect(html).not.toContain('<script>alert("x")</script>');
  });

  test('label drag remains stable across repeated rerenders', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(
      page,
      '.node.internal .conn-point[data-pos="e"]',
      '.node.external .conn-point[data-pos="w"]'
    );
    await page.evaluate(() => {
      state.arrows[0].label = 'Drag label';
      renderArrows();
    });

    await dragBy(page, '.arrow-object text', 30, 0);
    const firstOffset = await page.evaluate(() => state.arrows[0].labelOffsetX || 0);

    await page.evaluate(() => {
      for (let i = 0; i < 5; i++) {
        renderArrows();
      }
    });

    await dragBy(page, '.arrow-object text', 30, 0);
    const secondOffset = await page.evaluate(() => state.arrows[0].labelOffsetX || 0);
    const delta = secondOffset - firstOffset;

    expect(delta).toBeGreaterThan(15);
    expect(delta).toBeLessThan(60);
  });

  test('orthogonal endpoint drag preview matches orthogonal line style', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 760, 620);
    await addNode(page, 'external', 1080, 620);
    await addNode(page, 'internal', 1360, 620);
    const [fromId, firstTargetId, secondTargetId] = await getNodeIds(page);

    await dragBetween(
      page,
      `#node-${fromId} .conn-point[data-pos="e"]`,
      `#node-${firstTargetId} .conn-point[data-pos="w"]`
    );

    await page.evaluate(() => {
      state.arrows[0].lineStyle = 'orthogonal';
      state.arrows[0].bend = 0;
      state.arrows[0].orthoY = 40;
      selectArrow(state.arrows[0].id);
    });

    const handleBox = await page.locator('.arrow-endpoint-handle .hit').nth(1).boundingBox();
    const targetBox = await page.locator(`#node-${secondTargetId} .conn-point[data-pos="w"]`).boundingBox();

    if (!handleBox || !targetBox) {
      throw new Error('Could not resolve orthogonal endpoint drag preview elements');
    }

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 8 });

    const previewPath = await page.evaluate(() => wireTempPath?.getAttribute('d') || '');
    expect(previewPath).toContain(' L');
    expect(previewPath.includes(' C')).toBe(false);

    await page.mouse.up();
  });

  test('orthogonal handle drag remains stable across repeated rerenders', async ({ page }) => {
    await bootFresh(page);

    await addNode(page, 'internal', 860, 620);
    await addNode(page, 'external', 1180, 620);
    await dragBetween(
      page,
      '.node.internal .conn-point[data-pos="e"]',
      '.node.external .conn-point[data-pos="w"]'
    );
    await page.evaluate(() => {
      state.arrows[0].lineStyle = 'orthogonal';
      state.arrows[0].bend = 0;
      state.arrows[0].orthoY = 0;
      selectArrow(state.arrows[0].id);
    });

    await page.evaluate(() => {
      const arrow = state.arrows[0];
      const from = state.nodes.find(n => n.id === arrow.from);
      const to = state.nodes.find(n => n.id === arrow.to);
      const p1 = getPortXY(from, arrow.fromPos || 'e');
      const p2 = getPortXY(to, arrow.toPos || 'w');
      const info = buildArrowPath(p1, p2, arrow.fromPos || 'e', arrow.toPos || 'w', arrow.bend || 0, arrow.lineStyle || 'curved', 0, 0, arrow.orthoY || 0).hX;
      startOrthogonalHandleDrag(arrow.id, 'bend', info, true, { stopPropagation() {}, clientX: 0, clientY: 0 });
    });
    await page.evaluate(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 24, clientY: 0 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 24, clientY: 0 }));
    });
    const firstBend = await page.evaluate(() => state.arrows[0].bend || 0);

    await page.evaluate(() => {
      for (let i = 0; i < 5; i++) {
        renderArrows();
      }
      selectArrow(state.arrows[0].id);
    });

    await page.evaluate(() => {
      const arrow = state.arrows[0];
      const from = state.nodes.find(n => n.id === arrow.from);
      const to = state.nodes.find(n => n.id === arrow.to);
      const p1 = getPortXY(from, arrow.fromPos || 'e');
      const p2 = getPortXY(to, arrow.toPos || 'w');
      const info = buildArrowPath(p1, p2, arrow.fromPos || 'e', arrow.toPos || 'w', arrow.bend || 0, arrow.lineStyle || 'curved', 0, 0, arrow.orthoY || 0).hX;
      startOrthogonalHandleDrag(arrow.id, 'bend', info, true, { stopPropagation() {}, clientX: 0, clientY: 0 });
    });
    await page.evaluate(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 24, clientY: 0 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 24, clientY: 0 }));
    });
    const secondBend = await page.evaluate(() => state.arrows[0].bend || 0);
    const delta = secondBend - firstBend;

    expect(delta).toBeGreaterThan(10);
    expect(delta).toBeLessThan(50);
  });
});

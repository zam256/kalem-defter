import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createBackend, getDefaultVaultRoot } from '../lib/backend.mjs';
import { scanVault, writeDoc } from '../lib/vault.mjs';

async function main() {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'kalem-defter-test-'));
  const tempCfg = path.join(tempVault, '.test-cfg.json');
  const backend = createBackend({ configFile: tempCfg, vaultRoot: tempVault });

  async function req(urlPath, opts = {}) {
    const res = await backend.handleApiRequest({
      method: opts.method || 'GET',
      url: urlPath,
      body: opts.body,
    });
    return res;
  }

  async function reqJson(urlPath, opts = {}) {
    const res = await req(urlPath, opts);
    if (!res.ok) throw new Error(`${urlPath} -> ${res.status}: ${JSON.stringify(res.data)}`);
    return res.data;
  }

  try {
    await backend.ensureInitialized();

    // 0. Sağlık kontrolü (IPC transport)
    const health = await reqJson('/api/health');
    assert.equal(health.ok, true);
    assert.equal(health.transport, 'ipc');

    // 1. Config & font listesi (Inter ve Palatino olmamalı, Lora olmalı!)
    const cfgRes = await reqJson('/api/config');
    assert.ok(cfgRes.fonts.includes('Lora'), 'Lora listede olmalı');
    assert.ok(!cfgRes.fonts.includes('Palatino Linotype'), 'Palatino Linotype listede olmamalı');
    assert.ok(!cfgRes.fonts.includes('Inter'), 'Inter listede olmamalı');
    assert.equal(cfgRes.fonts.length, 11, '11 yerleşik açık kaynak font olmalı');

    // 1a. Sistem fontları uç noktası
    const sysFontsRes = await reqJson('/api/system-fonts');
    assert.ok(Array.isArray(sysFontsRes.bundledFonts) && sysFontsRes.bundledFonts.length === 11);
    assert.ok(Array.isArray(sysFontsRes.systemFonts), 'systemFonts dizi olmalı');

    // 1b. Varsayılan vault yolu sabit kullanıcı adı içermemeli
    const defaultVault = getDefaultVaultRoot();
    assert.ok(defaultVault.startsWith(os.homedir()), 'Varsayılan vault os.homedir() tabanlı olmalı');
    assert.ok(!defaultVault.includes('ibrahim') || os.homedir().includes('ibrahim'), 'Sabit kullanıcı yolu olmamalı');

    // 2. Statik font ve CSS dosyaları çözülüyor mu?
    for (const assetPath of [
      '/',
      '/styles/tokens.css',
      '/styles/app.css',
      '/icon.png',
      '/vendor/fonts/lora/400.css',
      '/vendor/fonts/ibm-plex-sans/300.css',
      '/vendor/fonts/geist-mono/400.css',
    ]) {
      const r = await backend.resolveStaticAsset(assetPath);
      assert.equal(r.status, 200, `${assetPath} 200 dönmeli`);
      const st = await fs.stat(r.filePath);
      assert.ok(st.isFile() && st.size > 0, `${assetPath} boş olmamalı`);
    }

    // Dizin traversal koruması
    const badFont = await backend.resolveStaticAsset('/vendor/fonts/lora/../../package.json');
    assert.ok(badFont.status === 403 || badFont.status === 404, 'Traversal engellenmeli');
    const badPublic = await backend.resolveStaticAsset('/../package.json');
    assert.equal(badPublic.status, 403, 'Public dışı erişim engellenmeli');

    // 3. Klasör CRUD
    const f1 = await reqJson('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ parent: 'Yazılar', name: 'Denemeler' }),
    });
    assert.equal(f1.path, 'Yazılar/Denemeler');

    // 4. Belge oluştur, güncelle ve zengin stillerle kaydet
    const richBody = [
      '## Giriş',
      '',
      'Bu bir **kalın**, *italik*, ***kalın italik***, <span data-weight="light">ince zarif</span> ve <mark>altın kehribar vurgulu</mark> test metnidir. Türkçe: ğüşıİöç.',
      '',
      'İç içe font: <span data-font="DejaVu Sans">DejaVu Sans ile yazılmış bir alıntı parçası</span>.',
      '',
      '> Güzel bir alıntı satırı.',
      '',
      '- [ ] İlk görev',
      '- [x] Tamamlanan görev',
    ].join('\n');

    const createdDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: 'Yazılar',
        title: 'Lora Test Yazısı',
        font: 'Lora',
        tags: ['deneme', 'tipografi'],
        mood: 'Sakin',
        body: richBody,
      }),
    });
    assert.equal(createdDoc.meta.font, 'Lora');

    // 4a. Sistem fontu kabul edilmeli, zararlı font adı Lora'ya düşmeli
    const sysFontDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: 'Yazılar',
        title: 'Sistem Fontu Testi',
        font: 'Liberation Serif',
        body: 'Örnek <span data-font="DejaVu Sans">satır içi sistem fontu</span> metni.',
      }),
    });
    assert.equal(sysFontDoc.meta.font, 'Liberation Serif');
    const sysDocxExp = await backend.exportDocx(sysFontDoc.path);
    assert.ok(sysDocxExp.buffer.length > 1000 && sysDocxExp.buffer[0] === 0x50 && sysDocxExp.buffer[1] === 0x4b);

    const badFontDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: 'Yazılar',
        title: 'Zararlı Font Testi',
        font: 'Evil"; alert(1)',
        body: 'Güvenlik testi.',
      }),
    });
    assert.equal(badFontDoc.meta.font, 'Lora', 'Geçersiz font adı Lora varsayılanına düşmeli');

    // 5. Belgeyi başka klasöre taşı
    const moved = await reqJson('/api/doc/move', {
      method: 'PATCH',
      body: JSON.stringify({ path: createdDoc.path, toFolder: 'Yazılar/Denemeler' }),
    });
    assert.ok(moved.path.startsWith('Yazılar/Denemeler/'));

    // 6. Güncelleme + forced snapshot + history restore
    await reqJson('/api/doc', {
      method: 'PUT',
      body: JSON.stringify({
        path: moved.path,
        meta: { ...createdDoc.meta, title: 'Lora Test Yazısı' },
        body: richBody + '\n\nEklenen yeni paragraf.',
        forceSnapshot: true,
        snapshotReason: 'Test snapshot',
      }),
    });
    const hist = await reqJson(`/api/history?path=${encodeURIComponent(moved.path)}`);
    assert.ok(hist.versions.length >= 1, 'Sürüm geçmişi oluşmalı');
    await reqJson('/api/history/restore', {
      method: 'POST',
      body: JSON.stringify({ path: moved.path, id: hist.versions[0].id }),
    });

    // 7. Bugünün günlüğü (rakamsız Türkçe ay klasörü!) + aynı güne ek günlük notu
    const jToday = await reqJson('/api/journal/today', {
      method: 'POST',
      body: JSON.stringify({ templateId: 'sabah' }),
    });
    assert.equal(jToday.created, true);
    assert.ok(/^Günlükler\/\d{4}\/[A-ZÇĞİÖŞÜa-zçğıöşü]+\/\d{4}-\d{2}-\d{2}\.md$/.test(jToday.doc.path), `Ay klasöründe sayı olmamalı: ${jToday.doc.path}`);

    // 7a. Ay klasörleri kronolojik sıralanmalı (Ocak -> Şubat -> Aralık)
    await reqJson('/api/journal/date', { method: 'POST', body: JSON.stringify({ date: '2026-01-15' }) });
    await reqJson('/api/journal/date', { method: 'POST', body: JSON.stringify({ date: '2026-02-10' }) });
    await reqJson('/api/journal/date', { method: 'POST', body: JSON.stringify({ date: '2026-12-22' }) });
    const treeData = await reqJson('/api/tree');
    const jRoot = treeData.tree.find((n) => n.name === 'Günlükler');
    const y2026 = jRoot?.children?.find((n) => n.name === '2026');
    const monthNames = (y2026?.children || []).map((c) => c.name);
    assert.deepEqual(monthNames, ['Ocak', 'Şubat', 'Aralık'], `Kronolojik ay sırası bekleniyordu: ${monthNames.join(', ')}`);

    // 7b. Kaldırılan /api/doc/suggest-title uç noktası 404 dönmeli
    const suggestRemoved = await req('/api/doc/suggest-title', {
      method: 'POST',
      body: JSON.stringify({ body: 'Herhangi bir metin', isJournal: true, date: '2026-12-22' }),
    });
    assert.equal(suggestRemoved.status, 404, '/api/doc/suggest-title kaldırılmış olmalı');

    // 7c. Günlüğe yazı kaydedince başlık otomatik değişmemeli; elle değişince korunmalı
    const savedJournal = await reqJson('/api/doc', {
      method: 'PUT',
      body: JSON.stringify({
        path: jToday.doc.path,
        meta: jToday.doc.meta,
        body: 'Bugün uzun bir **akşam yürüyüşü** yaptım ve yeni **kitap taslağı** üzerine düşündüm.',
      }),
    });
    assert.ok(!savedJournal.meta.title.includes(' — '), `Otomatik başlık eklenmemeliydi: ${savedJournal.meta.title}`);

    const manualSaved = await reqJson('/api/doc', {
      method: 'PUT',
      body: JSON.stringify({
        path: jToday.doc.path,
        meta: { ...savedJournal.meta, title: 'Benim Özel Başlığım' },
        body: 'Yeni içerik satırı ile güncellendi.',
      }),
    });
    assert.equal(manualSaved.meta.title, 'Benim Özel Başlığım', 'Elle yazılan başlık korunmalı');

    const jExtra = await reqJson('/api/journal/date', {
      method: 'POST',
      body: JSON.stringify({
        date: jToday.doc.meta.date,
        templateId: 'aksam',
        allowMultiple: true,
        titleSuffix: 'Akşam Değerlendirmesi',
      }),
    });
    assert.equal(jExtra.created, true);
    assert.ok(jExtra.doc.path.startsWith('Günlükler/'));
    assert.notEqual(jExtra.doc.path, jToday.doc.path, 'Ek günlük ayrı dosya olmalı');
    assert.ok(jExtra.doc.meta.title.includes('Akşam Değerlendirmesi'));

    // 7d. Hızlı ardışık PUT /api/doc son içeriği kayıpsız korumalı
    for (let k = 1; k <= 3; k++) {
      await reqJson('/api/doc', {
        method: 'PUT',
        body: JSON.stringify({
          path: jToday.doc.path,
          meta: manualSaved.meta,
          body: `Otomatik kayıt sürümü ${k}`,
        }),
      });
    }
    const afterRapid = await reqJson(`/api/doc?path=${encodeURIComponent(jToday.doc.path)}`);
    assert.equal(afterRapid.body.trim(), 'Otomatik kayıt sürümü 3');

    // 8. Tam metin arama
    const search = await reqJson(`/api/search?q=${encodeURIComponent('kehribar')}`);
    assert.ok(search.results.length >= 1, 'Arama eşleşmeli');

    // 9. Çöp kutusu ve geri yükleme
    const trashed = await reqJson(`/api/doc?path=${encodeURIComponent(jToday.doc.path)}`, { method: 'DELETE' });
    const trashList = await reqJson('/api/trash');
    assert.ok(trashList.items.some((x) => x.id === trashed.id));
    await reqJson('/api/trash/restore', {
      method: 'POST',
      body: JSON.stringify({ id: trashed.id }),
    });

    // 10. .md, tek .docx, klasör .docx ve klasör .zip dışa aktarımları (portsuz buffer)
    const mdExp = await backend.exportMarkdown(moved.path);
    const mdText = mdExp.buffer.toString('utf8');
    assert.ok(mdText.includes('Lora'));
    assert.ok(mdText.includes('DejaVu Sans'));
    assert.ok(mdText.includes('ğüşıİöç'));

    const docxExp = await backend.exportDocx(moved.path);
    assert.ok(docxExp.buffer.length > 1000 && docxExp.buffer[0] === 0x50 && docxExp.buffer[1] === 0x4b, 'Geçerli DOCX (ZIP) olmalı');

    const folderDocxExp = await backend.exportFolderDocxBuffer('Yazılar');
    assert.ok(folderDocxExp.buffer.length > 1000 && folderDocxExp.buffer[0] === 0x50 && folderDocxExp.buffer[1] === 0x4b);

    const folderZipExp = await backend.exportFolderZipBuffer('Yazılar');
    assert.ok(folderZipExp.buffer.length > 100 && folderZipExp.buffer[0] === 0x50 && folderZipExp.buffer[1] === 0x4b);

    // 11. Serbest Yazı başlıksız (hideTitle: true) & Özel şablon CRUD
    const freeDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: 'Yazılar', templateId: 'serbest', body: 'Sadece saf bir serbest metin.' }),
    });
    assert.equal(freeDoc.meta.hideTitle, true, 'Serbest Yazı varsayılan başlıksız olmalı');
    const freeDocxExp = await backend.exportDocx(freeDoc.path);
    assert.ok(freeDocxExp.buffer.length > 1000);

    const tplCreated = await reqJson('/api/templates', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Kitap Özeti',
        category: 'Yazı',
        description: 'Kitaptan alıntılar ve notlar.',
        tags: 'kitap, alıntı',
        mood: 'Odaklı',
        hideTitle: false,
        content: '## Önemli Alıntılar\n\n> İlk alıntı...',
      }),
    });
    assert.equal(tplCreated.template.isCustom, true);
    const tplUpdated = await reqJson('/api/templates', {
      method: 'PUT',
      body: JSON.stringify({
        id: tplCreated.template.id,
        name: 'Kitap Özeti v2',
        category: 'Yazı',
        description: 'Güncellenen şablon.',
        tags: ['kitap'],
        hideTitle: false,
        content: '## Kitap Notları\n\nAna düşünce:',
      }),
    });
    assert.equal(tplUpdated.template.name, 'Kitap Özeti v2');
    const docFromTpl = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: 'Yazılar', title: 'Sapiens', templateId: tplCreated.template.id }),
    });
    assert.ok(docFromTpl.body.includes('## Kitap Notları'), 'Özel şablon içeriği gelmeli');
    const tplAfterDel = await reqJson(`/api/templates?id=${encodeURIComponent(tplCreated.template.id)}`, { method: 'DELETE' });
    assert.ok(!tplAfterDel.templates.some((t) => t.id === tplCreated.template.id));

    // 12. Gelen Kutusu & Geri Bağlantılar ([[wiki-link]])
    const inboxDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: 'Gelen Kutusu',
        templateId: 'serbest',
        hideTitle: true,
        title: 'Hızlı Fikir',
        body: `Bu not [[${moved.path}|Lora Test Yazısı]] belgesine bağlanıyor.`,
      }),
    });
    const treeWithInbox = await reqJson('/api/tree');
    assert.equal(treeWithInbox.stats.inboxCount, 1, 'Gelen Kutusu sayacı 1 olmalı');
    assert.ok(treeWithInbox.docs.length >= 3, 'docs özeti dönmeli');

    const backRes = await reqJson(`/api/backlinks?path=${encodeURIComponent(moved.path)}`);
    assert.ok(backRes.backlinks.some((b) => b.path === inboxDoc.path), 'Geri bağlantı bulunmalı');

    const inboxDocxExp = await backend.exportDocx(inboxDoc.path);
    assert.ok(inboxDocxExp.buffer.length > 1000);

    await reqJson('/api/doc/move', {
      method: 'PATCH',
      body: JSON.stringify({ path: inboxDoc.path, toFolder: 'Yazılar' }),
    });
    const treeAfterTriage = await reqJson('/api/tree');
    assert.equal(treeAfterTriage.stats.inboxCount, 0, 'Sınıflandırıldıktan sonra Gelen Kutusu 0 olmalı');

    // 13. Özelleştirilebilir kısayollar kalıcılığı
    const savedSc = await reqJson('/api/config', {
      method: 'PUT',
      body: JSON.stringify({ shortcuts: { quickSearch: 'Ctrl+Shift+P' } }),
    });
    assert.equal(savedSc.config.shortcuts.quickSearch, 'Ctrl+Shift+P');
    const readSc = await reqJson('/api/config');
    assert.equal(readSc.config.shortcuts.quickSearch, 'Ctrl+Shift+P');
    await reqJson('/api/config', { method: 'PUT', body: JSON.stringify({ shortcuts: {} }) });

    // 14. Akıllı sistem klasörü koruması (Gelen Kutusu & Günlükler kilitli, Yazılar tamamen özgür)
    const sysTree = await reqJson('/api/tree');
    for (const sysName of ['Gelen Kutusu', 'Günlükler']) {
      const node = sysTree.tree.find((n) => n.name === sysName);
      assert.equal(node?.isSystem, true, `${sysName} isSystem=true olmalı`);

      const patchRes = await req('/api/folders', {
        method: 'PATCH',
        body: JSON.stringify({ path: sysName, toFolder: '', newName: `${sysName}-Yeni` }),
      });
      assert.equal(patchRes.status, 400, `${sysName} yeniden adlandırılamamalı`);

      const delRes = await req(`/api/folders?path=${encodeURIComponent(sysName)}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 400, `${sysName} silinememeli`);
    }
    const yazilarNode = sysTree.tree.find((n) => n.name === 'Yazılar');
    assert.equal(yazilarNode?.isSystem, false, 'Yazılar artık özgür (isSystem=false) olmalı');

    // Yazılar taşındığında veya yeniden adlandırıldığında ensureVaultStructure tekrar oluşturmamalı
    const flexVault = await fs.mkdtemp(path.join(os.tmpdir(), 'kalem-defter-flex-'));
    try {
      const flexCfg = path.join(flexVault, '.flex-cfg.json');
      const flexBackend = createBackend({ configFile: flexCfg, vaultRoot: flexVault });
      await flexBackend.ensureInitialized();
      const flexInitTree = await flexBackend.handleApiRequest({ method: 'GET', url: '/api/tree' });
      assert.ok(flexInitTree.data.tree.some((n) => n.name === 'Yazılar'), 'Yeni kasa Yazılar ile başlamalı');

      const renameYazilar = await flexBackend.handleApiRequest({
        method: 'PATCH',
        url: '/api/folders',
        body: JSON.stringify({ path: 'Yazılar', toFolder: '', newName: 'Makaleler' }),
      });
      assert.equal(renameYazilar.ok, true, 'Yazılar yeniden adlandırılabilmeli');
      assert.equal(renameYazilar.data.path, 'Makaleler');

      // Yeniden ensureInitialized / /api/tree sonrası Yazılar geri oluşmamalı
      await flexBackend.ensureInitialized();
      const flexAfterTree = await flexBackend.handleApiRequest({ method: 'GET', url: '/api/tree' });
      const rootNames = flexAfterTree.data.tree.filter((n) => n.type === 'folder').map((n) => n.name);
      assert.ok(!rootNames.includes('Yazılar'), `Yazılar geri yaratılmamalı: ${rootNames.join(', ')}`);
      assert.ok(rootNames.includes('Makaleler'));

      // POST /api/doc varsayılan klasör fallback'i Yazılar yokken köke yazmalı ve Yazılar'ı yaratmamalı
      const fallbackDoc = await flexBackend.handleApiRequest({
        method: 'POST',
        url: '/api/doc',
        body: JSON.stringify({ title: 'KokNot', body: 'Kök denemesi.' }),
      });
      assert.equal(fallbackDoc.ok, true);
      assert.equal(fallbackDoc.data.folder, '', 'Yazılar yokken varsayılan doc köke düşmeli');
    } finally {
      await fs.rm(flexVault, { recursive: true, force: true });
    }

    // 15. Klasör yeniden adlandırma & taşıma sırasında .history korunumu ve [[wiki-link]] güncellemesi
    const projA = await reqJson('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ parent: 'Yazılar', name: 'ProjeA' }),
    });
    const projNote = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: projA.path,
        title: 'Not',
        body: 'İlk içerik.',
      }),
    });
    await reqJson('/api/doc', {
      method: 'PUT',
      body: JSON.stringify({
        path: projNote.path,
        meta: projNote.meta,
        body: 'Güncellenmiş içerik.',
        forceSnapshot: true,
        snapshotReason: 'Klasör taşıma öncesi',
      }),
    });
    const histBefore = await reqJson(`/api/history?path=${encodeURIComponent(projNote.path)}`);
    assert.ok(histBefore.versions.length >= 1, 'Taşıma öncesi snapshot oluşmalı');

    const refDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: 'Yazılar',
        title: 'Referans',
        body: [
          'Normal bağlantı: [[Yazılar/ProjeA/Not.md|Özel Etiket]]',
          'Uzantısız bağlantı: [[Yazılar/ProjeA/Not]]',
          '```md',
          '[[Yazılar/ProjeA/Not.md]]',
          '```',
        ].join('\n'),
      }),
    });

    const renamedProj = await reqJson('/api/folders', {
      method: 'PATCH',
      body: JSON.stringify({ path: 'Yazılar/ProjeA', toFolder: 'Yazılar', newName: 'ProjeB' }),
    });
    assert.equal(renamedProj.path, 'Yazılar/ProjeB');
    assert.equal(renamedProj.updatedLinksCount, 2, 'Kod bloğu dışındaki 2 link güncellenmeli');

    const rootProj = await reqJson('/api/folders', {
      method: 'PATCH',
      body: JSON.stringify({ path: 'Yazılar/ProjeB', toFolder: '' }),
    });
    assert.equal(rootProj.path, 'ProjeB');
    assert.equal(rootProj.updatedLinksCount, 2, 'Kök dizine taşımada 2 link güncellenmeli');

    const movedProjNotePath = 'ProjeB/Not.md';
    const histAfterFolderMove = await reqJson(`/api/history?path=${encodeURIComponent(movedProjNotePath)}`);
    assert.ok(
      histAfterFolderMove.versions.some((v) => v.reason === 'Klasör taşıma öncesi'),
      'Klasör taşıma ve yeniden adlandırma sonrası sürüm geçmişi korunmalı'
    );

    const refAfterFolderMove = await reqJson(`/api/doc?path=${encodeURIComponent(refDoc.path)}`);
    assert.ok(refAfterFolderMove.body.includes('[[ProjeB/Not.md|Özel Etiket]]'), 'Etiketli tam yol güncellenmeli');
    assert.ok(refAfterFolderMove.body.includes('[[ProjeB/Not]]'), 'Uzantısız tam yol güncellenmeli');
    assert.ok(
      refAfterFolderMove.body.includes('```\n[[Yazılar/ProjeA/Not.md]]\n```') ||
        refAfterFolderMove.body.includes('```md\n[[Yazılar/ProjeA/Not.md]]\n```'),
      'Kod bloğu içindeki link değişmemeli'
    );

    const projBacklinks = await reqJson(`/api/backlinks?path=${encodeURIComponent(movedProjNotePath)}`);
    assert.ok(projBacklinks.backlinks.some((b) => b.path === refDoc.path), 'Taşıma sonrası backlink hâlâ bulunmalı');

    const singleMoveRes = await reqJson('/api/doc/move', {
      method: 'PATCH',
      body: JSON.stringify({ path: movedProjNotePath, toFolder: 'Yazılar', newName: 'YeniNot' }),
    });
    assert.equal(singleMoveRes.path, 'Yazılar/YeniNot.md');
    assert.equal(singleMoveRes.updatedLinksCount, 2, 'Tek belge taşıma/yeniden adlandırmada linkler güncellenmeli');

    const refAfterSingleMove = await reqJson(`/api/doc?path=${encodeURIComponent(refDoc.path)}`);
    assert.ok(refAfterSingleMove.body.includes('[[Yazılar/YeniNot.md|Özel Etiket]]'));
    assert.ok(refAfterSingleMove.body.includes('[[Yazılar/YeniNot]]'));

    const shortTarget = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: 'Yazılar', title: 'TekilHedef', body: 'Tekil içerik' }),
    });
    const shortRef = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: 'Yazılar', title: 'KisaRef', body: 'Bakınız [[TekilHedef|Bağ]].' }),
    });
    const shortRenamed = await reqJson('/api/doc/move', {
      method: 'PATCH',
      body: JSON.stringify({ path: shortTarget.path, toFolder: 'Yazılar', newName: 'YeniTekilHedef' }),
    });
    assert.equal(shortRenamed.updatedLinksCount, 1);
    const shortRefAfter = await reqJson(`/api/doc?path=${encodeURIComponent(shortRef.path)}`);
    assert.ok(shortRefAfter.body.includes('[[YeniTekilHedef|Bağ]]'), 'Kısa wiki-link güncellenmeli');

    // 16. scanVault önbellek doğrulaması (miss -> hit -> tek dosya invalidation)
    const cacheVault = await fs.mkdtemp(path.join(os.tmpdir(), 'kalem-defter-cache-'));
    try {
      await writeDoc(cacheVault, 'Yazılar/A.md', { meta: { title: 'A' }, body: 'Birinci yazı.' });
      await writeDoc(cacheVault, 'Yazılar/B.md', { meta: { title: 'B' }, body: 'İkinci yazı.' });
      const scan1 = await scanVault(cacheVault);
      assert.equal(scan1.cacheStats.misses, 2, 'İlk taramada 2 dosya okunmalı');
      assert.equal(scan1.cacheStats.hits, 0);

      const scan2 = await scanVault(cacheVault);
      assert.equal(scan2.cacheStats.misses, 0, 'İkinci taramada hiç disk okuma olmamalı');
      assert.equal(scan2.cacheStats.hits, 2, 'İkinci taramada 2 dosya önbellekten gelmeli');

      await writeDoc(cacheVault, 'Yazılar/A.md', { meta: { title: 'A' }, body: 'İkinci sürüm.' });
      const scan3 = await scanVault(cacheVault);
      assert.equal(scan3.cacheStats.misses, 1, 'Güncellenen tek dosya yeniden okunmalı');
      assert.equal(scan3.cacheStats.hits, 1, 'Değişmeyen dosya önbellekten gelmeli');
    } finally {
      await fs.rm(cacheVault, { recursive: true, force: true });
    }

    // 17. Şablon → klasör bağlama (hazır + özel şablon + klasör yeniden adlandırma senkronu)
    const bindRes = await reqJson('/api/templates/folder', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'serbest', folder: 'Yazılar/Denemeler' }),
    });
    assert.equal(bindRes.folder, 'Yazılar/Denemeler');
    const tplsAfterBind = await reqJson('/api/templates');
    assert.equal(tplsAfterBind.templates.find((t) => t.id === 'serbest')?.folder, 'Yazılar/Denemeler');

    const boundFreeDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ templateId: 'serbest', body: 'Bağlı serbest yazı.' }),
    });
    assert.ok(boundFreeDoc.path.startsWith('Yazılar/Denemeler/'), `Bağlı klasöre gitmeli: ${boundFreeDoc.path}`);

    const explicitInboxDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: 'Gelen Kutusu', templateId: 'serbest', body: 'Hızlı yakala.' }),
    });
    assert.ok(explicitInboxDoc.path.startsWith('Gelen Kutusu/'), `Açık klasör öncelikli olmalı: ${explicitInboxDoc.path}`);

    const boundCustomTpl = await reqJson('/api/templates', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Deneme Şablonu',
        category: 'Yazı',
        folder: 'Yazılar/Denemeler',
        description: 'Klasöre bağlı özel şablon.',
        content: '## Taslak\n\nMetin...',
      }),
    });
    assert.equal(boundCustomTpl.template.folder, 'Yazılar/Denemeler');
    const boundCustomDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ title: 'Bağlı Özel', templateId: boundCustomTpl.template.id }),
    });
    assert.ok(boundCustomDoc.path.startsWith('Yazılar/Denemeler/'), `Özel şablon bağlı klasöre gitmeli: ${boundCustomDoc.path}`);

    await reqJson('/api/folders', {
      method: 'PATCH',
      body: JSON.stringify({ path: 'Yazılar/Denemeler', toFolder: 'Yazılar', newName: 'DenemeArsivi' }),
    });
    const tplsAfterRename = await reqJson('/api/templates');
    assert.equal(tplsAfterRename.templates.find((t) => t.id === 'serbest')?.folder, 'Yazılar/DenemeArsivi');
    assert.equal(tplsAfterRename.templates.find((t) => t.id === boundCustomTpl.template.id)?.folder, 'Yazılar/DenemeArsivi');

    const unbindRes = await reqJson('/api/templates/folder', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'serbest', folder: '' }),
    });
    assert.equal(unbindRes.folder, '');
    await reqJson(`/api/templates?id=${encodeURIComponent(boundCustomTpl.template.id)}`, { method: 'DELETE' });

    // 18. Joplin modüler klasör sıralama, çok katmanlı yuvalama & zengin ağaç alanları
    const fA = await reqJson('/api/folders', { method: 'POST', body: JSON.stringify({ parent: '', name: 'KatmanA' }) });
    const fB = await reqJson('/api/folders', { method: 'POST', body: JSON.stringify({ parent: fA.path, name: 'AltB' }) });
    const fC = await reqJson('/api/folders', { method: 'POST', body: JSON.stringify({ parent: fB.path, name: 'DerinC' }) });
    const fD = await reqJson('/api/folders', { method: 'POST', body: JSON.stringify({ parent: '', name: 'HedefD' }) });
    assert.equal(fC.path, 'KatmanA/AltB/DerinC');

    await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: fC.path, title: 'Derin Not', body: 'Çok katmanlı **önizleme** testi.' }),
    });

    // Kök klasör özel sıralaması (sistem klasörleri dahil)
    const customRootOrder = ['HedefD', 'Günlükler', 'KatmanA', 'Gelen Kutusu', 'Yazılar'];
    await reqJson('/api/folders/order', {
      method: 'PUT',
      body: JSON.stringify({ parent: '', order: customRootOrder }),
    });
    const orderedTree = await reqJson('/api/tree');
    const orderedRootNames = orderedTree.tree.filter((n) => n.type === 'folder').map((n) => n.name);
    assert.deepEqual(
      orderedRootNames.slice(0, customRootOrder.length),
      customRootOrder,
      `Özel kök sırası korunmalı: ${orderedRootNames.join(', ')}`
    );

    // Yinelemeli not sayıları ve hasSubfolders kontrolü
    const nodeA = orderedTree.tree.find((n) => n.name === 'KatmanA');
    assert.equal(nodeA?.directNoteCount, 0);
    assert.equal(nodeA?.noteCount, 1, 'KatmanA alt klasördeki notu saymalı');
    assert.equal(nodeA?.hasSubfolders, true);

    // Zengin belge alanları (preview, created, updated, wordCount)
    const deepDocSummary = orderedTree.docs.find((d) => d.title === 'Derin Not');
    assert.ok(deepDocSummary?.preview?.includes('önizleme'), 'preview alanı temiz metin içermeli');
    assert.ok(deepDocSummary?.created, 'created alanı olmalı');
    assert.ok(deepDocSummary?.updated, 'updated alanı olmalı');
    assert.ok(deepDocSummary?.wordCount >= 3, 'wordCount alanı olmalı');

    // Başka dala taşıma (KatmanA/AltB -> HedefD/AltB, derinlik korunmalı)
    const movedBranch = await reqJson('/api/folders', {
      method: 'PATCH',
      body: JSON.stringify({ path: fB.path, toFolder: fD.path }),
    });
    assert.equal(movedBranch.path, 'HedefD/AltB');
    const afterBranchMove = await reqJson('/api/tree');
    const nodeD = afterBranchMove.tree.find((n) => n.name === 'HedefD');
    assert.equal(nodeD?.noteCount, 1, 'Taşınan dalın notu HedefD altında sayılmalı');
    assert.equal(nodeD?.children?.find((c) => c.name === 'AltB')?.children?.find((c) => c.name === 'DerinC')?.noteCount, 1);

    // Atomik taşıma + insertBefore ile köke konumlandırma
    const promoted = await reqJson('/api/folders', {
      method: 'PATCH',
      body: JSON.stringify({ path: 'HedefD/AltB', toFolder: '', insertBefore: 'Günlükler' }),
    });
    assert.equal(promoted.path, 'AltB');
    const afterPromote = await reqJson('/api/tree');
    const promotedRootNames = afterPromote.tree.filter((n) => n.type === 'folder').map((n) => n.name);
    assert.ok(
      promotedRootNames.indexOf('AltB') === promotedRootNames.indexOf('Günlükler') - 1,
      `AltB, Günlükler'in hemen üstünde olmalı: ${promotedRootNames.join(', ')}`
    );

    // Klasör silme sonrası folderOrder temizlenmeli
    const delAltB = await reqJson('/api/folders?path=AltB', { method: 'DELETE' });
    assert.ok(!delAltB.folderOrder?.['']?.includes('AltB'), 'Silinen klasör folderOrder içinden çıkarılmalı');

    // 19. /api/blocks kaldırılmış olmalı (404), meta.textAlign kalıcılığı ve force sistem klasörü silme korunmalı
    const blocksRemoved = await req('/api/blocks');
    assert.equal(blocksRemoved.status, 404, '/api/blocks kaldırılmış olmalı');

    const alignedDoc = await reqJson('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: '', title: 'HizaliYazi', body: '<p data-align="center">Ortalanmış satır</p>' }),
    });
    const alignedSaved = await reqJson('/api/doc', {
      method: 'PUT',
      body: JSON.stringify({
        path: alignedDoc.path,
        meta: { ...alignedDoc.meta, textAlign: 'justify' },
        body: alignedDoc.body,
      }),
    });
    assert.equal(alignedSaved.meta.textAlign, 'justify', 'meta.textAlign kalıcı olmalı');

    // Ayrı kasada force=1 ile sistem klasörü (Gelen Kutusu) silme ve geri yaratılmama doğrulaması
    const sysDelVault = await fs.mkdtemp(path.join(os.tmpdir(), 'kalem-defter-sysdel-'));
    try {
      const sysCfg = path.join(sysDelVault, '.sys-cfg.json');
      const sysBackend = createBackend({ configFile: sysCfg, vaultRoot: sysDelVault });
      await sysBackend.ensureInitialized();
      const forceDel = await sysBackend.handleApiRequest({
        method: 'DELETE',
        url: `/api/folders?path=${encodeURIComponent('Gelen Kutusu')}&force=1&permanent=1`,
      });
      assert.equal(forceDel.ok, true, 'force=1 ile sistem klasörü silinebilmeli');
      assert.ok(forceDel.data.deletedSystemFolders.includes('Gelen Kutusu'));
      await sysBackend.ensureInitialized();
      const afterTree = await sysBackend.handleApiRequest({ method: 'GET', url: '/api/tree' });
      assert.ok(!afterTree.data.folders.includes('Gelen Kutusu'), 'Silinen sistem klasörü geri yaratılmamalı');

      // Geri oluşturma
      const restoreSys = await sysBackend.handleApiRequest({
        method: 'POST',
        url: '/api/folders',
        body: JSON.stringify({ parent: '', name: 'Gelen Kutusu' }),
      });
      assert.equal(restoreSys.ok, true);
      assert.ok(!restoreSys.data.deletedSystemFolders?.includes('Gelen Kutusu'));
    } finally {
      await fs.rm(sysDelVault, { recursive: true, force: true });
    }

    console.log('SMOKE_TEST_OK', JSON.stringify({
      transport: 'ipc',
      docxBytes: docxExp.buffer.length,
      folderDocxBytes: folderDocxExp.buffer.length,
      folderZipBytes: folderZipExp.buffer.length,
      historyCount: hist.versions.length,
      searchHits: search.results.length,
      backlinksCount: backRes.backlinks.length,
    }));
  } finally {
    await fs.rm(tempVault, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('SMOKE_TEST_FAIL:', err);
  process.exit(1);
});

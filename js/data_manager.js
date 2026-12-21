// --- データ取得・初期化 ---
async function fetchAllDB() {
    const ts = Date.now(), base = './data';
    try {
        const [c, s, a, credits] = await Promise.all([
            fetch(`${base}/cards.json?t=${ts}`), 
            fetch(`${base}/skills.json?t=${ts}`), 
            fetch(`${base}/abilities.json?t=${ts}`),
            fetch(`${base}/credits.json?t=${ts}`).catch(() => null)
        ]);
        
        if(c && c.ok) cardsDB = await c.json(); 
        if(s && s.ok) skillsDB = await s.json(); 
        if(a && a.ok) abilitiesDB = await a.json();
        if (credits?.ok) {
            try { creditsDB = normalizeCreditRows(await credits.json()); } catch { creditsDB = []; }
        }
        
        if (typeof renderCardList === 'function') renderCardList(); 
        if (typeof renderInventory === 'function') renderInventory(); 
        if (typeof renderSAList === 'function') renderSAList(); 
        if (typeof updateAutoComplete === 'function') updateAutoComplete(); 
        if (typeof initNationSelect === 'function') initNationSelect(); // ★追加
        if (typeof updateCalc === 'function') updateCalc();
        
    } catch(e) { console.error(e); }
}

// --- インベントリ管理 ---
function saveInv() { 
    localStorage.setItem('tra_my_cards', JSON.stringify(myCards)); 
}

window.toggleOwn = (key, checked) => {
    if(!myCards[key]) myCards[key] = { level: 50 };
    myCards[key].owned = checked;
    saveInv(); 
    if (typeof renderInventory === 'function') renderInventory();
};

window.updateOwnLvl = (key, lvl) => {
    if(!myCards[key]) myCards[key] = { owned: true };
    myCards[key].level = lvl;
    saveInv();
};

window.invSetAll = (owned) => {
    cardsDB.forEach(c => {
        const key = c.name+"_"+c.title;
        const maxL = c.rarity==='SSR'?50:45;
        myCards[key] = { owned: owned, level: maxL };
    });
    saveInv(); 
    if (typeof renderInventory === 'function') renderInventory();
};

// --- GitHub API連携 ---
async function pushToGH(file, data, msg, rawContent = null, expectedSha = undefined) {
    // 変更: 画面入力ではなくlocalStorageから取得
    const token = devToken;
    const repo = GITHUB_REPO;
    
    if (!devAuthenticated || !token) {
        alert("開発者認証がされていません。メニューの「管理者ログイン」からログインしてください。");
        return false; 
    }
    
    let path;
    if (['cards.json','skills.json','abilities.json','info.json','credits.json'].includes(file)) {
        path = 'data/' + file;
    } else if (file.startsWith('../img/cards/')) {
        const name = file.slice('../img/cards/'.length);
        if (!name || /[\/\\]/.test(name) || !name.endsWith('.png')) return false;
        path = 'img/cards/' + name;
    } else return false;
    const url = `https://api.github.com/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;

    try {
        let sha = expectedSha;
        if (sha === undefined) {
            const g = await fetch(url, { headers:{'Authorization':`token ${token}`} });
            if (g.status === 401 || g.status === 403) {
                if (g.status === 401) logoutDev(false);
                alert("GitHub認証に失敗しました。トークンを確認してください。");
                return false;
            }
            if (g.ok) {
                sha = (await g.json()).sha;
            } else if (g.status !== 404) {
                alert(`GitHub API エラー: ${g.status} ${g.statusText}`);
                return false;
            }
        }
        
        const content = rawContent 
            ? rawContent 
            : btoa(unescape(encodeURIComponent(JSON.stringify(data, null, 2))));
            
        // 送信用ペイロードの構築（新規作成時は sha を含めない）
        const payload = {
            message: msg,
            content: content
        };
        if (sha) {
            payload.sha = sha;
        }

        const res = await fetch(url, { 
            method:'PUT', 
            headers:{
                'Authorization':`token ${token}`,
                'Content-Type': 'application/json'
            }, 
            body: JSON.stringify(payload) 
        });
        
        if (!res.ok) {
            if (res.status === 401) logoutDev(false);
            const errJson = await res.json();
            throw new Error(errJson.message || "Update Failed");
        }
        
        return true;
    } catch(e) { 
        console.error(e); 
        alert("エラーが発生しました: " + e.message);
        return false; 
    }
}

// カードとスキルの編集で共通。再取得できない場合は手元の古い配列で上書きしない。
async function latestMasterData(file, allowMissing = false) {
    const token = devToken;
    const repo = GITHUB_REPO;
    if (!devAuthenticated || !token) throw new Error('管理者ログインが必要です。');
    const response = await fetch(`https://api.github.com/repos/${repo}/contents/data/${file}`, {
        headers: { 'Authorization': `token ${token}` },
        cache: 'no-store'
    });
    if (response.status === 401) logoutDev(false);
    if (response.status === 404 && allowMissing) {
        if (!devAuthenticated || devToken !== token) throw new Error('管理者セッションが終了しました。');
        return { rows: null, sha: null };
    }
    if (!response.ok) throw new Error(`${file} を取得できません（${response.status}）`);
    const result = await response.json();
    if (!devAuthenticated || devToken !== token) throw new Error('管理者セッションが終了しました。');
    return { rows: JSON.parse(decodeURIComponent(escape(atob(result.content)))), sha: result.sha };
}

async function saveCardToGH() {
    if (!requireDevAuth()) return;
    if (cardOrderDraft) return alert('並び順の編集を終了してください。');
    const name = document.getElementById('editName').value.trim();
    let rawTitle = document.getElementById('editTitle').value.trim(); 
    if(!name) return alert("名前を入力してください");
    const releaseType = document.querySelector('#editReleaseGroup .active').dataset.release;

    // 【変更】称号に自動で【】を付与
    if (rawTitle && !rawTitle.startsWith("【")) rawTitle = "【" + rawTitle;
    if (rawTitle && !rawTitle.endsWith("】")) rawTitle = rawTitle + "】";
    const title = rawTitle;

    const btn = document.getElementById('btnSaveCard');
    if(btn) { btn.disabled = true; btn.innerText = "保存中..."; }

    // 値の取得
    const rarity = document.getElementById('editRarity').value;
    const growthRate = parseInt(document.getElementById('editGrowth').value);
    
    // ポジションとプレースタイルの取得
    const styleInput = document.getElementById('editPlayStyle');
    const playStyle = styleInput.value === styleInput.dataset.inferred ? '' : styleInput.value;
    
    const stats = {}; 
    document.querySelectorAll('.edit-val').forEach(i => {
        if(i.value) stats[i.dataset.stat] = parseFloat(i.value);
    });
    
    const bonuses = [];
    document.querySelectorAll('#editBonusList > div').forEach(r => {
        const t = r.querySelector('.edit-b-type').value;
        const v = parseFloat(r.querySelector('.edit-b-val').value);
        if(t && v) bonuses.push({ type: t, value: v });
    });
    const legacyType = bonuses.length > 0 ? bonuses[0].type : "";
    const legacyVal = bonuses.length > 0 ? bonuses[0].value : 0;

    const special_effects = [];
    document.querySelectorAll('#editSpecialEffectList > div').forEach(r => {
        const t = r.querySelector('.edit-se-type').value;
        const v = parseFloat(r.querySelector('.edit-se-val').value);
        if(t && v) special_effects.push({ type: t, value: v });
    });

    const capturedAbilities = JSON.parse(JSON.stringify(currentEditingSkills));

    try {
        const previewImg = document.getElementById('editCardPreview');
        if (previewImg && previewImg.src && previewImg.src.startsWith('data:image/')) {
            const fileName = `${name}_${title}.png`;
            const contentBase64 = previewImg.src.split(',')[1];
            
            const imgRes = await pushToGH(`../img/cards/${fileName}`, null, `Add image: ${fileName}`, contentBase64);
            if (!imgRes) throw new Error("画像の保存に失敗しました");
        }

        // JSONデータ構築
        const {rows: latestCardsDB, sha} = await latestMasterData('cards.json');
        const i = latestCardsDB.findIndex(x => x.name === name && x.title === title);
        const nc = {
            ...latestCardsDB[i],
            title, name, rarity: rarity, release_type: releaseType,
            play_style: playStyle,
            bonuses: bonuses, bonus_type: legacyType, bonus_value: legacyVal,
            special_effects: special_effects,
            abilities: capturedAbilities, 
            stats,
            growth_rate: growthRate
        };

        if (growthRate === 6) delete nc.growth_rate;
        if (i >= 0 && !Object.hasOwn(latestCardsDB[i], 'play_style') && !playStyle) delete nc.play_style;

        if (i >= 0) latestCardsDB[i] = nc;
        else {
            nc.implementation_order = nextImplementationOrder(latestCardsDB);
            latestCardsDB.push(nc);
        }
        if(await pushToGH('cards.json', latestCardsDB, `Update Card: ${name}`, null, sha)) {
            cardsDB = latestCardsDB;
            alert("保存しました"); 
            renderCardList(); 
            currentEditCardIndex = cardsDB.findIndex(x => x.name === name && x.title === title);
            isCardEditorDirty = false;
        }

    } catch (e) {
        console.error(e);
        alert("エラーが発生しました: " + e.message);
    } finally {
        if(btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> 保存 (画像+データ)'; }
    }
}

async function deleteCard(idx) {
    if (!requireDevAuth() || cardOrderDraft) return;
    const card = cardsDB[idx];
    if (!card || !confirm(card.name+'を削除しますか？')) return;
    try {
        const snapshot = await latestMasterData('cards.json');
        const updated = snapshot.rows.filter(c=>cardOrderKey(c)!==cardOrderKey(card));
        if (await pushToGH('cards.json',updated,'Delete Card',null,snapshot.sha)) {
            cardsDB = updated;
            renderCardList(); renderInventory(); renderDatabase();
        }
    } catch(error) { alert(error.message); }
}

async function batchRegisterCards() {
    if (!requireDevAuth()) return;
    if (cardOrderDraft) return alert('並び順の編集を終了してください。');
    try {
        const value = JSON.parse(document.getElementById('aiPasteCard').value);
        const inputCards = Array.isArray(value) ? value : [value];
        const snapshot = await latestMasterData('cards.json');
        const next = snapshot.rows;
        for (const card of inputCards) {
            if (!card?.name || typeof card.title !== 'string') throw new Error('カード名と称号が必要です。');
            const index = next.findIndex(c=>c.name===card.name && c.title===card.title);
            if (index >= 0) next[index] = {...next[index],...card};
            else next.push({ ...card, implementation_order: card.implementation_order ?? nextImplementationOrder(next) });
        }
        if (await pushToGH('cards.json',next,'Bulk Update',null,snapshot.sha)) {
            cardsDB = next;
            renderCardList(); renderInventory(); renderDatabase();
            alert('保存成功');
        }
    } catch(error) { alert('JSONまたは通信エラー：'+error.message); }
}

// 改名処理が中断した場合に備え、同じ編集セッション内で識別する。
const pendingSkillRelinks = new Map();

// --- 【書き換え対象】window.saveSA ---
window.saveSA = async () => {
    if (!requireDevAuth()) return;
    const type = currentAdminSaTab || 'skill';
    
    let newName = '';
    let newRarity = 'Gold';
    
    if (type === 'skill') {
        newName = document.getElementById('saName').value.trim();
        newRarity = getSaBtnChipVal('saRarity') || 'Gold';
    } else {
        newName = document.getElementById('saAbilityNameInput').value.trim();
        newRarity = getSaBtnChipVal('saAbilityRarity') || 'Gold';
    }

    const editor = document.getElementById(type === 'skill' ? 'skillAdminForm' : 'abilityAdminForm');
    const dialog = editor.closest('#cardSkillDialog');
    const originalName = editor.dataset.originalName;
    let originalRarity = editor.dataset.originalRarity || "";

    const isEditMode = editor.dataset.isEditMode === "true";

    if(!newName) return alert("名称を入力してください"); 

    const btn = document.getElementById('btnSaveSA');
    const saveLabel = btn.textContent;
    if (dialog) dialog.querySelector('.btn-close').disabled = true;
    if(btn) { btn.disabled = true; btn.innerText = "処理中..."; }

    try {
        const fileName = (type === 'skill') ? 'skills.json' : 'abilities.json';

        const data = { name: newName, rarity: newRarity }; 
        
        if(type === 'skill'){ 
            // 1. フォーメーション条件 (配列)
            data.formation_condition = getSaBtnChipMultiVals('saFormPos');
            data.activation_positions = getSaBtnChipMultiVals('saActivation');
            
            // 2. 発動エリア
            data.area = Array.from(document.querySelectorAll('#saAreaGrid .area-cell')).map(c => c.classList.contains('active') ? 1 : 0); 
            
            // 3. 発動条件
            data.skill_type = getSaBtnChipVal('saSkillType');
            data.situation = getSaBtnChipMultiVals('saSituation'); // 複数取得

            // 4. 効果
            data.params = [];
            data.ally_params = [];
            for (const grp of document.querySelectorAll('#saParamRows .param-input-group')) {
                const triggerBtn = grp.querySelector('.param-select-trigger');
                const stat = triggerBtn ? triggerBtn.dataset.stat : '';
                const inputs = Array.from(grp.querySelectorAll('input[type="number"]'));
                if (!stat && inputs.every(i => !i.value && !i.validity.badInput)) continue;
                if (!stat) {
                    triggerBtn.focus();
                    return alert('パラメータを選択してください。');
                }
                const missing = inputs.find(i => !Number.isFinite(i.valueAsNumber));
                if (missing) {
                    missing.focus();
                    return alert(`${stat}のLv.1〜5の値を入力してください。`);
                }
                const rows = grp.querySelector('.param-recipient').value === 'ally' ? data.ally_params : data.params;
                rows.push({ stat, values: inputs.map(i => i.valueAsNumber) });
            }
            data.additional_effect = getSaBtnChipMultiVals('saAddEffect'); // 複数取得

            // 5. パスターゲット
            const ptMode = currentPassTargetMode || 'none';
            if (ptMode !== 'none') {
                data.pass_target = {};
                if (ptMode === 'pos') {
                    data.pass_target.pos = getSaBtnChipMultiVals('saPassPos');
                } else if (ptMode === 'area') {
                    data.pass_target.area = Array.from(document.querySelectorAll('#saPassTargetGrid .area-cell')).map(c => c.classList.contains('active') ? 1 : 0);
                }
                const prioritySkills = getSaBtnChipMultiVals('saPassPriority'); // 複数取得
                if (prioritySkills.length > 0) data.pass_target.priority_skill_type = prioritySkills;
            } else {
                const prioritySkills = getSaBtnChipMultiVals('saPassPriority'); // 複数取得
                if (prioritySkills.length > 0) {
                    data.pass_target = { priority_skill_type: prioritySkills };
                }
            }

            data.note = document.getElementById('saNote').value;

        } else { 
            // Ability
            data.condition = document.getElementById('saCondition').value; 
            const targets = [];
            document.querySelectorAll('input[name="sa_ability_param"]:checked').forEach(c => targets.push(c.value));
            data.targets = targets;
        }

        const isMatch = (item, name, rarity) => {
            const itemR = item.rarity || "";
            const targetR = rarity || "";
            return item.name === name && itemR === targetR;
        };

        const snapshot = await latestMasterData(fileName);
        const originalRows = snapshot.rows;
        const targetDB = originalRows.slice();
        const prior = isEditMode ? targetDB.findIndex(item => isMatch(item, originalName, originalRarity)) : -1;
        const same = targetDB.findIndex(item => isMatch(item, newName, newRarity));
        const relink = isEditMode && !isMatch(data, originalName, originalRarity);
        const sourceKey = JSON.stringify([type, originalName, originalRarity]);
        const relinkKey = JSON.stringify([newName, newRarity]);
        const pending = pendingSkillRelinks.get(sourceKey);
        const retry = pending === relinkKey;
        if (pending && !retry) {
            return alert('参照の更新が途中です。前回と同じ名称・レアリティで保存を再試行してください。');
        }
        if (isEditMode && prior < 0) return alert('編集元の項目が見つかりません。登録済みの一覧を更新してください。');
        if (!retry && same >= 0 && ((prior >= 0 && prior !== same) || (dialog && !isEditMode))) {
            return alert('同じ名称とレアリティが登録済みです。登録済みの項目から編集してください。');
        }
        const index = prior >= 0 ? prior : same;
        if (index < 0) targetDB.push(data);
        else {
            targetDB[index] = { ...targetDB[index], ...data };
            if (type === 'skill' && !data.pass_target) delete targetDB[index].pass_target;
        }

        // 改名・レアリティ変更時だけ、該当する参照を更新する。カード編集中の他の値は送信しない。
        function updateRefs(card) {
            return card.abilities.map(ref => {
                const item = resolveCardSA(card, ref);
                if (item.name !== originalName || (originalRarity && item.rarity !== originalRarity)) return ref;
                return { ...(typeof ref === 'object' ? ref : {}), name: newName, rarity: newRarity };
            });
        }
        const linkedCards = relink ? await latestMasterData('cards.json') : null;
        let refsChanged = false;
        if (linkedCards) {
            linkedCards.rows.forEach((card, i) => {
                if (!card.abilities?.length) return;
                const refs = updateRefs(card);
                if (refs.some((ref, j) => ref !== card.abilities[j])) {
                    linkedCards.rows[i] = { ...card, abilities: refs };
                    refsChanged = true;
                }
            });
        }
        let finalRows = targetDB;
        if (refsChanged || retry) {
            // 参照更新中は新旧の両方が引けるようにする。失敗時は同じ編集画面で再試行できる。
            const staged = originalRows.slice();
            if (same < 0) staged.push(targetDB[index]);
            else staged[same] = targetDB[index];
            if (!await pushToGH(fileName, staged, `Prepare ${type}: ${newName}`, null, snapshot.sha)) return;
            pendingSkillRelinks.set(sourceKey, relinkKey);
            if (refsChanged && !await pushToGH('cards.json', linkedCards.rows,
                `Relink ${type}: ${originalName} → ${newName}`, null, linkedCards.sha)) {
                return alert('参照を更新できませんでした。新旧の定義は保存済みです。この画面で保存を再試行してください。');
            }
            const stagedSnapshot = await latestMasterData(fileName);
            const oldIndex = stagedSnapshot.rows.findIndex(item => isMatch(item, originalName, originalRarity));
            const newIndex = stagedSnapshot.rows.findIndex(item => isMatch(item, newName, newRarity));
            if (oldIndex < 0 || newIndex < 0) throw new Error('保存中に登録内容が変更されました。');
            const updated = stagedSnapshot.rows[newIndex];
            finalRows = stagedSnapshot.rows.map((item, i) => i === oldIndex ? updated : item).filter((_, i) => i !== newIndex);
            if (!await pushToGH(fileName, finalRows, `Update ${type}: ${newName} (${newRarity})`, null, stagedSnapshot.sha)) {
                return alert('参照は更新済みです。旧定義の整理を行うため、この画面で保存を再試行してください。');
            }
            pendingSkillRelinks.delete(sourceKey);
        } else if (!await pushToGH(fileName, targetDB, `Update ${type}: ${newName} (${newRarity})`, null, snapshot.sha)) {
            return;
        }
        if (relink) {
            const draft = { rarity: document.getElementById('editRarity').value, abilities: currentEditingSkills };
            currentEditingSkills = updateRefs(draft);
            for (const card of new Set([...cardsDB, ...selectedSlots])) {
                if (card?.abilities?.length) card.abilities = updateRefs(card);
            }
            const targets = type === 'skill' ? selectedTargetSkills : selectedTargetAbilities;
            const targetIndex = targets.indexOf(`${originalName}::${originalRarity || 'Gold'}`);
            if (targetIndex >= 0) targets[targetIndex] = `${newName}::${newRarity}`;
        }
        if (type === 'skill') skillsDB = finalRows;
        else abilitiesDB = finalRows;
        editor.dataset.isEditMode = "true";
        editor.dataset.originalName = newName;
        editor.dataset.originalRarity = newRarity;
        if (dialog && !isEditMode) addSkillToCard(newName, newRarity);
        if (relink) renderLinkedSkills();
        if (dialog) dialog.close();
        
        alert("保存完了しました。");
        renderSAList();
        updateAutoComplete();

    } catch(e) {
        console.error(e);
        alert("エラーが発生しました: " + e.message);
    } finally {
        if (dialog) dialog.querySelector('.btn-close').disabled = false;
        if(btn) { btn.disabled = false; btn.textContent = saveLabel; }
    }
};

window.deleteSA = async (type,name,rarity) => {
    if (!requireDevAuth() || !confirm(name+' ('+(rarity || '旧データ')+') を削除しますか？')) return;
    const file = type === 'skill' ? 'skills.json' : 'abilities.json';
    try {
        const snapshot = await latestMasterData(file);
        const updated = snapshot.rows.filter(item=>item.name!==name || (item.rarity||'')!==(rarity||''));
        if (await pushToGH(file,updated,'Delete SA',null,snapshot.sha)) {
            if (type==='skill') skillsDB=updated; else abilitiesDB=updated;
            renderSAList(); updateAutoComplete();
        }
    } catch(error) { alert(error.message); }
};

// --- プロファイル管理 ---
function saveProfilesToLocal() {
    localStorage.setItem('tra_profiles', JSON.stringify(profiles));
}

let currentFormationName = '';

function captureSimulationState() {
    return {
        condition:Number(document.getElementById('conditionMod').value)||1,
        nation:selectedNation, targetRarity:selectedTargetRarity,
        manualGap:!!isManualGapMode, targetPct:Number(document.getElementById('targetPct').value),
        policy:currentSimMode, customWeights:customWeightsOrder.slice(),
        skills:selectedTargetSkills.slice(), abilities:selectedTargetAbilities.slice(),
        mobileMode:document.body.dataset.mobileSim || 'manual',
        slots:Array.from({length:6},(_,index)=>{
            const card=selectedSlots[index];
            return card ? {name:card.name,title:card.title} : null;
        })
    };
}

function showFormationName(name) {
    currentFormationName = name || '';
    document.getElementById('simSavedName').textContent = name ? '編成名：'+name : '';
}

window.saveProfile = (name) => {
    const cleanName = (name || '').trim();
    if (!cleanName) { alert('保存名を入力してください'); return false; }
    if (Object.hasOwn(profiles,cleanName) && !confirm('「'+cleanName+'」を上書き保存しますか？')) return false;
    const data={pos:selectedPos,style:selectedStyle,sim:captureSimulationState()};
    for (const stat of [...STATS,...GK_STATS]) {
        for (const prefix of ['now_','max_']) {
            const key=prefix+stat, el=document.getElementById(key);
            if (el) data[key]=el.value;
        }
    }
    profiles={...profiles,[cleanName]:data};
    saveProfilesToLocal();
    showFormationName(cleanName);
    renderProfileSelector();
    alert('「'+cleanName+'」を保存しました');
    return true;
};

window.loadProfile = (name) => {
    if (!name || !Object.hasOwn(profiles,name)) return;
    const data=profiles[name];
    if (!data || typeof data !== 'object') return;
    const pos=POS_MAP[data.pos] ? data.pos :
        Object.keys(POS_BONUS_MAPPING).find(p=>POS_BONUS_MAPPING[p].includes(data.pos));
    if (pos) {
        selectPos(pos);
        if (STYLE_ICONS[data.style]) selectStyle(data.style);
    } else if (data.sim) {
        selectedPos=null;
        selectedStyle=null;
        document.querySelectorAll('#posGrid .pos-chip').forEach(btn=>btn.classList.remove('active'));
        document.getElementById('styleGrid').replaceChildren();
        expandSelection();
    }
    for (const stat of [...STATS,...GK_STATS]) {
        for (const prefix of ['now_','max_']) {
            const key=prefix+stat, el=document.getElementById(key);
            if (el && data[key] !== undefined) el.value=data[key];
        }
    }
    const sim=data.sim;
    if (sim && typeof sim==='object') {
        selectNation(typeof sim.nation==='string'?sim.nation:'');
        if (['1','2','3'].includes(String(sim.targetRarity))) selectTargetRarity(String(sim.targetRarity));
        const condition=[1,1.25,1.5].includes(Number(sim.condition))?Number(sim.condition):1;
        const conditionButton=document.querySelectorAll('.cond-btn')[[1,1.25,1.5].indexOf(condition)];
        if (conditionButton) changeCondition(condition,conditionButton);
        if (typeof sim.manualGap==='boolean' && sim.manualGap!==isManualGapMode) toggleManualGapMode();
        if (Number.isFinite(Number(sim.targetPct))) {
            const input=document.getElementById('targetPct');
            input.value=sim.targetPct;
            document.getElementById('targetPctDisp').textContent=input.value;
        }
        customWeightsOrder=Array.isArray(sim.customWeights) ? sim.customWeights.filter(stat=>[...STATS,...GK_STATS].includes(stat)) : [];
        setSimMode(['balanced','ovr','custom'].includes(sim.policy)?sim.policy:'balanced');
        selectedTargetSkills=Array.isArray(sim.skills)?sim.skills.filter(id=>typeof id==='string'): [];
        selectedTargetAbilities=Array.isArray(sim.abilities)?sim.abilities.filter(id=>typeof id==='string'): [];
        let missing=0;
        selectedSlots=Array.from({length:6},(_,index)=>{
            const ref=Array.isArray(sim.slots)?sim.slots[index]:null;
            if(!ref) return null;
            const card=cardsDB.find(c=>c.name===ref.name&&c.title===ref.title);
            if(!card) missing++;
            return card||null;
        });
        setMobileSimMode(sim.mobileMode==='auto'?'auto':'manual');
        const hasCards=selectedSlots.some(Boolean);
        document.body.classList.toggle('sim-no-result',!hasCards);
        if (hasCards && sim.mobileMode==='auto' && innerWidth<=768) slideSimPane('right');
        updateAutoComplete();
        renderSimTargetSummaryBadges();
        if(missing) alert(missing+'枚のカードが現在のカードデータに見つからず、空き枠にしました。');
    }
    showFormationName(name);
    updateCalc();
};

window.deleteProfile = name => {
    if (!name || !Object.hasOwn(profiles,name)) return;
    if (confirm('「'+name+'」のデータを削除しますか？')) {
        delete profiles[name];
        saveProfilesToLocal();
        if (currentFormationName===name) showFormationName('');
        renderProfileSelector();
    }
};

window.exportBackup = () => {
    const backup = { profiles: profiles, myCards: myCards, timestamp: new Date().toLocaleString() };
    document.getElementById('backupArea').value = JSON.stringify(backup);
    alert("データを書き出しました。");
};

window.importBackup = () => {
    try {
        const json = document.getElementById('backupArea').value;
        if (!json) return alert("データを貼り付けてください");
        const data = JSON.parse(json);
        if (data.profiles) profiles = data.profiles;
        if (data.myCards) myCards = data.myCards;
        saveProfilesToLocal();
        saveInv();
        renderInventory();
        renderDatabase();
        showFormationName('');
        updateCalc();
        alert("復元完了。");
    } catch (e) { alert("JSONエラー"); }
};

// --- 画像アップロード機能 (Admin用) ---

window.uploadCardImage = async () => {
    if (!requireDevAuth()) return;
    const input = document.getElementById('cardImgUpload');
    const status = document.getElementById('imgUploadStatus');
    const name = document.getElementById('editName').value;
    const title = document.getElementById('editTitle').value;

    if (!input.files || !input.files[0]) {
        alert("画像ファイルを選択してください");
        return;
    }
    if (!name || !title) {
        alert("ファイル名を生成するため、先に「選手名」と「称号」を入力してください");
        return;
    }

    const file = input.files[0];
    const fileName = `${name}_${title}.png`;
    status.innerText = "エンコード中...";

    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const contentBase64 = e.target.result.split(',')[1];
            
            status.innerText = "アップロード中...";
            
            const success = await pushToGH(
                `../img/cards/${fileName}`,
                null,
                `Add image: ${fileName}`,
                contentBase64
            );

            if (success) {
                status.innerText = "アップロード成功！";
                alert(`画像を保存しました: img/cards/${fileName}`);
            } else {
                status.innerText = "アップロード失敗";
            }
        } catch (err) {
            console.error(err);
            status.innerText = "エラー発生";
        }
    };
    reader.readAsDataURL(file);
};

window.batchRegisterSA = async () => {
    if (!requireDevAuth()) return;
    try {
        const value = JSON.parse(document.getElementById('aiPasteSA').value);
        const items = Array.isArray(value) ? value : [value];
        if (items.some(item=>!item?.name)) throw new Error('名称が必要です。');
        const byType = [items.filter(item=>Array.isArray(item.area)), items.filter(item=>!Array.isArray(item.area))];
        let saved = 0;
        for (const [index, rows] of byType.entries()) {
            if (!rows.length) continue;
            const file = index===0?'skills.json':'abilities.json';
            const snapshot = await latestMasterData(file);
            for (const row of rows) {
                const match = snapshot.rows.findIndex(item=>item.name===row.name && (item.rarity||'')===(row.rarity||''));
                if (match>=0) snapshot.rows[match]={...snapshot.rows[match],...row};
                else snapshot.rows.push(row);
            }
            if (!await pushToGH(file,snapshot.rows,'Bulk SA Update',null,snapshot.sha)) continue;
            if(index===0) skillsDB=snapshot.rows; else abilitiesDB=snapshot.rows;
            saved+=rows.length;
        }
        alert(saved+'件 / '+items.length+'件 保存');
        renderSAList(); updateAutoComplete();
    } catch(error) { alert('JSONまたは通信エラー：'+error.message); }
};

// --- 管理者認証 ---
// GitHub自身の認証と書込権限を確認したセッションだけで管理画面・送信入口を有効化する。
let devAuthenticated = false;
let devToken = '';
let devAuthAttempt = 0;
let devAuthBusy = false;

function requireDevAuth() {
    if (devAuthenticated && devToken) return true;
    alert('管理者ログインが必要です。');
    return false;
}

function updateDevUI() {
    document.getElementById('adminLinks').style.display = devAuthenticated ? 'block' : 'none';
    const status = document.getElementById('drawerLoginStatus');
    status.textContent = devAuthenticated ? 'ログイン中：管理者' : 'ログイン中：ユーザー';
    status.disabled = devAuthenticated;
}
let developerTapCount = 0;
window.tapDeveloperLogin = () => {
    if (devAuthenticated) return;
    if (++developerTapCount === 7) {
        developerTapCount = 0;
        document.getElementById('appDrawer').classList.remove('open');
        document.getElementById('drawerOverlay').classList.remove('open');
        openDevModal();
    }
};

function eraseStoredDevToken() {
    for (const storage of [localStorage,sessionStorage]) {
        storage.removeItem('gh_token');
        storage.removeItem('gh_repo');
    }
}

async function validateDevToken(token) {
    if (!token) throw new Error('トークンを入力してください。');
    const options = { headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},cache:'no-store',
        signal: AbortSignal.timeout(20000) };
    const userRes = await fetch('https://api.github.com/user',options);
    if (!userRes.ok) throw new Error('GitHub認証に失敗しました。トークンを確認してください。');
    const user = await userRes.json();
    if (!user.login) throw new Error('GitHubユーザーを確認できませんでした。');
    const scopes = userRes.headers.get('X-OAuth-Scopes');
    if (token.startsWith('ghp_') && scopes !== null &&
        !scopes.split(',').map(v=>v.trim()).some(s=>s==='repo'||s==='public_repo')) {
        throw new Error('トークンにリポジトリ書込用のスコープがありません。');
    }
    const repoRes = await fetch('https://api.github.com/repos/'+GITHUB_REPO,options);
    if (!repoRes.ok) throw new Error('対象リポジトリを参照できません。');
    const repo = await repoRes.json();
    if (repo.full_name?.toLowerCase() !== GITHUB_REPO.toLowerCase() || repo.permissions?.push !== true) {
        throw new Error('対象リポジトリへの書込権限がありません。');
    }
    // 細粒度トークンの実際の書込可否はGitHubのPUT応答でも確認される。
    const content = await fetch('https://api.github.com/repos/'+GITHUB_REPO+'/contents/data/cards.json',options);
    if (!content.ok) throw new Error('対象リポジトリのデータを読み込めません。');
    return user.login;
}

async function authenticateDev(token, remember, manual) {
    const attempt = ++devAuthAttempt;
    devAuthBusy = true;
    devAuthenticated = false;
    devToken = '';
    updateDevUI();
    const status = document.getElementById('devAuthStatus');
    const button = document.getElementById('btnDevSubmit');
    button.disabled = true;
    status.textContent = 'GitHubで認証を確認中…';
    try {
        await validateDevToken(token);
        if (attempt !== devAuthAttempt) return;
        devToken = token;
        devAuthenticated = true;
        eraseStoredDevToken();
        const storage = remember ? localStorage : sessionStorage;
        storage.setItem('gh_token',token);
        storage.setItem('gh_repo',GITHUB_REPO);
        document.getElementById('devAuthToken').value = '';
        document.getElementById('devAuthModal').style.display = 'none';
        status.textContent = '';
        // プレビュー等で公開ファイルを取得できない場合、認証済みの履歴からも復元する。
        restoreAuthenticatedAnnouncements();
    } catch(error) {
        if (attempt !== devAuthAttempt) return;
        const networkError = error instanceof TypeError || error.name === 'TimeoutError';
        if (!networkError) eraseStoredDevToken();
        status.textContent = networkError ? 'GitHubとの通信に失敗しました。もう一度ログインしてください。' : error.message;
        if (manual) alert(status.textContent);
    } finally {
        if (attempt === devAuthAttempt) {
            devAuthBusy = false;
            button.disabled = false;
            updateDevUI();
        }
    }
}

window.openDevModal = () => {
    if (devAuthenticated) return;
    document.getElementById('devAuthModal').style.display = 'flex';
};
window.closeDevModal = () => {
    if (devAuthBusy) {
        ++devAuthAttempt;
        devAuthBusy = false;
        document.getElementById('btnDevSubmit').disabled = false;
    }
    document.getElementById('devAuthToken').value = '';
    document.getElementById('devAuthStatus').textContent = '';
    document.getElementById('devAuthModal').style.display = 'none';
};
window.submitDevAuth = async () => {
    if (devAuthBusy) return;
    const token = document.getElementById('devAuthToken').value.trim();
    if (!token) return alert('GitHubのトークンを入力してください。');
    await authenticateDev(token,document.getElementById('devRemember').checked,true);
};

window.logoutDev = (notify = true) => {
    ++devAuthAttempt;
    devAuthBusy = false;
    devAuthenticated = false;
    devToken = '';
    eraseStoredDevToken();
    document.getElementById('devAuthToken').value = '';
    document.getElementById('btnDevSubmit').disabled = false;
    if (typeof cancelCardOrderEdit === 'function' && cardOrderDraft && !orderSaving) cancelCardOrderEdit();
    updateDevUI();
    if (currentView.startsWith('admin-')) switchView('database');
    if (notify) alert('ログアウトしました。');
};

window.checkDevLogin = async () => {
    const remembered = localStorage.getItem('gh_token');
    const token = remembered || sessionStorage.getItem('gh_token');
    document.getElementById('devRemember').checked = !!remembered;
    updateDevUI();
    if (token) await authenticateDev(token,!!remembered,false);
};

// --- お知らせ配信と送信履歴 (Admin用) ---
// 旧単独データを履歴の1件目として扱う。公開中の1件は従来と同じ最上位の形で保存する。
function announcementRows(data) {
    const source = Array.isArray(data?.history) ? data.history : [data];
    const seen = new Set();
    return source.filter(row=>{
        if (!validAnnouncement(row) || seen.has(String(row.id))) return false;
        seen.add(String(row.id));
        return true;
    }).map(row=>{
        const {id,date,title,message,updated_at} = row;
        return {id,date:date || '',title,message,...(updated_at ? {updated_at} : {})};
    });
}

function announcementDocument(rows,revision) {
    const data = {...rows[0],history:rows};
    if (Number.isSafeInteger(revision) && revision>0) data.revision=revision;
    return data;
}

function normalizeAnnouncementData(data) {
    if (!validAnnouncement(data) && !Array.isArray(data?.history)) return null;
    const rows = announcementRows(data);
    if (Array.isArray(data.history) && data.history.length && !rows.length) return null;
    return announcementDocument(rows,data.revision);
}

function announcementRevision(data) {
    if (Number.isSafeInteger(data?.revision) && data.revision>0) return data.revision;
    return announcementRows(data).reduce((latest,row)=>{
        const id = Number(row.id);
        const updated = Date.parse(row.updated_at);
        return Math.max(latest,Number.isSafeInteger(id)?id:0,Number.isFinite(updated)?updated:0);
    },0);
}

// 公開データの取得は管理者認証と分離する。配信成功時にも同じ公開履歴を端末に保持する。
const ANNOUNCEMENT_CACHE_KEY = 'tra_public_announcements';
let announcementLoadState = 'idle';
let announcementLoadTask = null;
let announcementGeneration = 0;
let announcementRepositoryAvailable = false;

function setAnnouncementData(data,state='ready') {
    infoDB = normalizeAnnouncementData(data);
    announcementLoadState = state;
    announcementGeneration++;
    if (infoDB) {
        try { localStorage.setItem(ANNOUNCEMENT_CACHE_KEY,JSON.stringify(infoDB)); }
        catch (error) { console.warn('お知らせの端末保存に失敗しました',error); }
    }
    if (typeof renderPublicAnnouncementList === 'function') renderPublicAnnouncementList();
}

function loadCachedAnnouncements() {
    if (infoDB) return;
    try {
        const data = normalizeAnnouncementData(JSON.parse(localStorage.getItem(ANNOUNCEMENT_CACHE_KEY)||'null'));
        if (data) setAnnouncementData(data,'cached');
    } catch (error) { console.warn('お知らせの端末保存データを読み込めませんでした',error); }
}

async function fetchAnnouncementSource(url,repository=false) {
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),5000);
    try {
        const options = {cache:'no-store',signal:controller.signal};
        if (repository) options.credentials='omit';
        const response = await fetch(url,options);
        if (!response.ok) return {data:null,missing:response.status===404};
        let data = await response.json();
        if (repository) {
            if (typeof data.content !== 'string') return {data:null,missing:false};
            data = JSON.parse(decodeURIComponent(escape(atob(data.content))));
        }
        return {data:normalizeAnnouncementData(data),missing:false};
    } catch {
        return {data:null,missing:false};
    } finally {
        clearTimeout(timeout);
    }
}

window.loadPublicAnnouncements = () => {
    if (announcementLoadTask) return announcementLoadTask;
    loadCachedAnnouncements();
    const generation = announcementGeneration;
    announcementLoadState = 'loading';
    renderPublicAnnouncementList();
    const ts = Date.now();
    announcementLoadTask = Promise.all([
        fetchAnnouncementSource('https://api.github.com/repos/'+GITHUB_REPO+'/contents/data/info.json',true),
        fetchAnnouncementSource('./data/info.json?t='+ts)
    ]).then(([repository,local])=>{
        // 取得開始後の管理者操作を古い通信結果で上書きしない。
        if (generation !== announcementGeneration) return;
        announcementRepositoryAvailable = !!repository.data;
        const currentRevision = announcementRevision(infoDB);
        const localRevision = announcementRevision(local.data);
        if (repository.data) {
            // 配信直後など、一時的に古い版が返っても確認済みの更新を失わない。
            if (infoDB?.revision && currentRevision>announcementRevision(repository.data)) {
                announcementLoadState = 'cached';
            } else setAnnouncementData(repository.data);
        } else if (local.data && (!infoDB || localRevision>currentRevision ||
            (localRevision===currentRevision &&
                (local.data.revision || announcementRows(local.data).length>=announcementRows(infoDB).length)))) {
            setAnnouncementData(local.data);
        } else if (infoDB) {
            announcementLoadState = 'cached';
        } else {
            announcementLoadState = repository.missing && local.missing ? 'ready' : 'unavailable';
        }
    }).finally(()=>{
        announcementLoadTask = null;
        renderPublicAnnouncementList();
    });
    return announcementLoadTask;
};

// ローカル配信ファイルも公開APIも利用できないプレビューでは、認証済み管理者の読込を補完する。
async function restoreAuthenticatedAnnouncements() {
    if (announcementRepositoryAvailable || !devAuthenticated) return;
    const generation = announcementGeneration;
    const attempt = devAuthAttempt;
    try {
        const snapshot = await latestMasterData('info.json',true);
        if (attempt!==devAuthAttempt || !devAuthenticated || generation!==announcementGeneration) return;
        const data = announcementDocument(announcementRows(snapshot.rows),snapshot.rows?.revision);
        setAnnouncementData(data);
        announcementRepositoryAvailable = true;
        if (currentView==='admin-info') renderAnnouncementHistory();
        showUnreadAnnouncement();
    } catch (error) {
        console.warn('認証済みのお知らせ履歴を取得できませんでした',error);
    }
}

let announcementEdit = null;
let announcementBusy = false;

function updateAnnouncementControls() {
    const btn = document.getElementById('btnPublishInfo');
    btn.disabled = announcementBusy;
    document.getElementById('infoTitle').disabled = announcementBusy;
    document.getElementById('infoMessage').disabled = announcementBusy;
    btn.textContent = announcementBusy ? '処理中…' : announcementEdit ? '変更を保存' : 'お知らせを配信';
    const cancel = document.getElementById('btnCancelInfoEdit');
    cancel.hidden = !announcementEdit;
    cancel.disabled = announcementBusy;
    document.getElementById('btnRefreshInfoHistory').disabled = announcementBusy;
    document.querySelectorAll('#announcementHistoryList button').forEach(button=>button.disabled=announcementBusy);
}

function setAnnouncementBusy(busy) {
    announcementBusy = busy;
    updateAnnouncementControls();
}

window.resetAnnouncementEditor = () => {
    announcementEdit = null;
    document.getElementById('infoEditorTitle').textContent = '新規お知らせ';
    document.getElementById('infoTitle').value = '';
    document.getElementById('infoMessage').value = '';
    updateAnnouncementControls();
};

function sameAnnouncement(a,b) {
    return a && b && String(a.id) === String(b.id) && a.title === b.title &&
        a.message === b.message && a.date === b.date && a.updated_at === b.updated_at;
}

function beginAnnouncementEdit(row) {
    if (!requireDevAuth() || announcementBusy) return;
    const title = document.getElementById('infoTitle');
    const message = document.getElementById('infoMessage');
    if (!sameAnnouncement(announcementEdit,row)) {
        const dirty = title.value !== (announcementEdit?.title || '') || message.value !== (announcementEdit?.message || '');
        if (dirty && !confirm('編集中の入力内容を取り消しますか？')) return;
        announcementEdit = {...row};
        title.value = row.title;
        message.value = row.message;
        document.getElementById('infoEditorTitle').textContent = 'お知らせを編集';
        document.getElementById('infoPublishStatus').textContent = '';
        updateAnnouncementControls();
    }
    document.getElementById('infoEditorTitle').scrollIntoView({block:'start'});
    title.focus({preventScroll:true});
}

function renderAnnouncementHistory() {
    const rows = announcementRows(infoDB);
    const list = document.getElementById('announcementHistoryList');
    document.getElementById('announcementHistoryCount').textContent = rows.length+'件';
    list.replaceChildren();
    if (!rows.length) {
        const empty = document.createElement('p');
        empty.className = 'filter-note';
        empty.textContent = '送信履歴はありません。';
        list.append(empty);
    }
    rows.forEach((row,index)=>{
        const card = document.createElement('article');
        card.className = 'announcement-history-row';
        const heading = document.createElement('h5');
        heading.textContent = row.title;
        const meta = document.createElement('p');
        meta.className = 'filter-note announcement-meta';
        meta.textContent = [row.date,index===0 ? '現在公開中' : '',row.updated_at ? '編集済み' : ''].filter(Boolean).join(' ・ ');
        const message = document.createElement('p');
        message.className = 'announcement-history-message';
        message.textContent = row.message;
        const actions = document.createElement('div');
        actions.className = 'announcement-history-actions';
        const edit = document.createElement('button');
        edit.className = 'btn btn-sm';
        edit.textContent = '編集';
        edit.type = 'button';
        edit.onclick = ()=>beginAnnouncementEdit(row);
        const remove = document.createElement('button');
        remove.className = 'btn btn-sm announcement-delete';
        remove.textContent = '削除';
        remove.type = 'button';
        remove.onclick = ()=>deleteAnnouncement(row);
        actions.append(edit,remove);
        card.append(heading,meta,message,actions);
        list.append(card);
    });
    updateAnnouncementControls();
}

window.refreshAnnouncementHistory = async () => {
    if (!requireDevAuth() || announcementBusy) return;
    const status = document.getElementById('infoPublishStatus');
    setAnnouncementBusy(true);
    status.textContent = '送信履歴を読み込み中…';
    try {
        const snapshot = await latestMasterData('info.json',true);
        setAnnouncementData(announcementDocument(announcementRows(snapshot.rows),snapshot.rows?.revision));
        renderAnnouncementHistory();
        status.textContent = '';
    } catch (error) {
        status.textContent = '送信履歴を読み込めませんでした。'+error.message;
    } finally {
        setAnnouncementBusy(false);
    }
};

async function persistAnnouncementHistory(rows,snapshot,message) {
    const revision = Math.max(Date.now(),announcementRevision(snapshot.rows)+1);
    const data = announcementDocument(rows,revision);
    if (!await pushToGH('info.json',data,message,null,snapshot.sha)) return false;
    setAnnouncementData(data);
    renderAnnouncementHistory();
    return true;
}

window.saveInfoToGH = async () => {
    if (!requireDevAuth() || announcementBusy) return;
    const title = document.getElementById('infoTitle').value.trim();
    const message = document.getElementById('infoMessage').value.trim();
    if (!title || !message) return alert('タイトルとメッセージを入力してください');
    const editing = announcementEdit;
    if (!confirm(editing ? 'このお知らせの変更を保存しますか？' : 'このお知らせを全ユーザー向けに公開しますか？')) return;
    const status = document.getElementById('infoPublishStatus');
    setAnnouncementBusy(true);
    status.textContent = '';

    try {
        const snapshot = await latestMasterData('info.json',true);
        const rows = announcementRows(snapshot.rows);
        if (editing) {
            const index = rows.findIndex(row=>String(row.id)===String(editing.id));
            if (index < 0 || !sameAnnouncement(rows[index],editing)) {
                setAnnouncementData(announcementDocument(rows,snapshot.rows?.revision));
                renderAnnouncementHistory();
                status.textContent = 'このお知らせは更新または削除されています。最新の履歴から選び直してください。';
                return;
            }
            rows[index] = {...rows[index],title,message,updated_at:new Date().toISOString()};
        } else {
            const previousIds = rows.map(row=>Number(row.id)).filter(Number.isFinite);
            const id = Math.max(Date.now(),announcementRevision(snapshot.rows)+1,...previousIds.map(value=>value+1));
            rows.unshift({id,date:new Date().toLocaleDateString('ja-JP'),title,message});
        }
        if (await persistAnnouncementHistory(rows,snapshot,editing ? 'Edit announcement' : 'Publish announcement')) {
            resetAnnouncementEditor();
            status.textContent = editing ? '変更を保存しました。' : '公開しました。次回起動時に未読ユーザーへ表示されます。';
            alert(editing ? 'お知らせを編集しました' : 'お知らせを公開しました');
        } else status.textContent = '保存できませんでした。入力内容は保持されています。';
    } catch(error) {
        console.error(error);
        status.textContent = '保存できませんでした。入力内容は保持されています。'+error.message;
    } finally {
        setAnnouncementBusy(false);
    }
};

async function deleteAnnouncement(row) {
    if (!requireDevAuth() || announcementBusy || !confirm('「'+row.title+'」を送信履歴から削除しますか？')) return;
    const status = document.getElementById('infoPublishStatus');
    setAnnouncementBusy(true);
    status.textContent = '';
    try {
        const snapshot = await latestMasterData('info.json',true);
        const rows = announcementRows(snapshot.rows);
        const current = rows.find(item=>String(item.id)===String(row.id));
        if (!sameAnnouncement(current,row)) {
            setAnnouncementData(announcementDocument(rows,snapshot.rows?.revision));
            renderAnnouncementHistory();
            status.textContent = 'このお知らせは更新または削除されています。最新の履歴を確認してください。';
            return;
        }
        if (await persistAnnouncementHistory(rows.filter(item=>String(item.id)!==String(row.id)),snapshot,'Delete announcement')) {
            if (announcementEdit && String(announcementEdit.id)===String(row.id)) resetAnnouncementEditor();
            status.textContent = 'お知らせを削除しました。';
        } else status.textContent = '削除できませんでした。';
    } catch(error) {
        status.textContent = '削除できませんでした。'+error.message;
    } finally {
        setAnnouncementBusy(false);
    }
}


// 配列順は維持し、明示の実装順だけを保存する。
window.saveCardOrderEdit = async () => {
    if (!devAuthenticated || !cardOrderDraft || orderSaving) return;
    finishOrderDrag(false);
    const before = cardsInImplementationOrder().map(cardOrderKey);
    if (cardOrderDraft.every((key,index)=>key===before[index])) {
        cancelCardOrderEdit();
        return alert('実装順の変更はありません。');
    }
    orderSaving = true;
    const buttons = [...document.querySelectorAll('#orderEditActions button')];
    buttons.forEach(btn=>btn.disabled=true);
    try {
        const snapshot = await latestMasterData('cards.json');
        const index = new Map(cardOrderDraft.map((key,i)=>[key,cardOrderDraft.length-i]));
        if (index.size !== snapshot.rows.length || snapshot.rows.some(card=>!index.has(cardOrderKey(card)))) {
            return alert('登録済みカードが更新されました。一覧を再読み込みしてから並び替えてください。');
        }
        const updated = snapshot.rows.map(card=>({...card, implementation_order:index.get(cardOrderKey(card))}));
        if (await pushToGH('cards.json',updated,'Update card implementation order',null,snapshot.sha)) {
            const edited = cardsDB[currentEditCardIndex];
            cardsDB = updated;
            if (edited) currentEditCardIndex = cardsDB.findIndex(card=>cardOrderKey(card)===cardOrderKey(edited));
            orderSaving = false;
            cancelCardOrderEdit();
            renderDatabase();
            alert('実装順を保存しました。');
        }
    } catch(error) {
        alert('実装順の保存に失敗しました。'+error.message);
    } finally {
        orderSaving = false;
        buttons.forEach(btn=>btn.disabled=false);
        if (!devAuthenticated && cardOrderDraft) cancelCardOrderEdit();
    }
};


// ---- クレジット ----
function normalizeCreditRows(data) {
    if (!Array.isArray(data)) return [];
    return data.filter(row=>row && typeof row.role==='string' && Array.isArray(row.members))
        .map(row=>({role:row.role.trim(),members:row.members.filter(name=>typeof name==='string').map(name=>name.trim()).filter(Boolean)}))
        .filter(row=>row.role && row.members.length);
}

window.openSpecialThanksModal = () => {
    document.getElementById('appDrawer').classList.remove('open');
    document.getElementById('drawerOverlay').classList.remove('open');
    const body=document.getElementById('specialThanksBody');
    body.replaceChildren();
    if (!creditsDB.length) {
        body.textContent='クレジットは準備中です。';
    } else for (const credit of creditsDB) {
        const section=document.createElement('section');
        section.className='credit-role';
        const heading=document.createElement('h5');
        heading.textContent=credit.role;
        const list=document.createElement('ul');
        for (const name of credit.members) {
            const member=document.createElement('li');
            member.textContent=name;
            list.append(member);
        }
        section.append(heading,list);
        body.append(section);
    }
    document.getElementById('specialThanksModal').style.display='flex';
};
window.closeSpecialThanksModal=()=>document.getElementById('specialThanksModal').style.display='none';

window.appendCreditRole = (credit={role:'',members:[]}) => {
    if (!devAuthenticated) return;
    const row=document.createElement('section');
    row.className='credit-editor-row';
    const role=document.createElement('input');
    role.className='credit-role-input';
    role.placeholder='役名';
    role.setAttribute('aria-label','役名');
    role.value=credit.role;
    const members=document.createElement('textarea');
    members.className='credit-member-input';
    members.placeholder='メンバー（1行に1人）';
    members.setAttribute('aria-label','メンバーリスト');
    members.value=credit.members.join('\n');
    const remove=document.createElement('button');
    remove.type='button';remove.className='btn btn-sm';remove.textContent='役名を削除';
    remove.onclick=()=>row.remove();
    row.append(role,members,remove);
    document.getElementById('creditRoleRows').append(row);
};

function renderCreditEditor() {
    document.getElementById('creditRoleRows').replaceChildren();
    document.getElementById('creditSaveStatus').textContent='';
    if (creditsDB.length) creditsDB.forEach(row=>appendCreditRole(row));
    else appendCreditRole();
}

window.saveSpecialThanks = async () => {
    if (!requireDevAuth()) return;
    const rows=[...document.querySelectorAll('#creditRoleRows .credit-editor-row')].map(row=>({
        role:row.querySelector('.credit-role-input').value.trim(),
        members:row.querySelector('.credit-member-input').value.split(/\r?\n/).map(name=>name.trim()).filter(Boolean)
    })).filter(row=>row.role || row.members.length);
    if (rows.some(row=>!row.role || !row.members.length)) return alert('役名とメンバーの両方を入力してください。');
    const button=document.getElementById('btnSaveCredits');
    const status=document.getElementById('creditSaveStatus');
    if(button.disabled || !confirm('クレジットを公開しますか？')) return;
    button.disabled=true;
    status.textContent='保存中…';
    try {
        if(await pushToGH('credits.json',rows,'Update Special Thanks')) {
            creditsDB=rows;
            status.textContent='保存しました。';
        } else status.textContent='保存できませんでした。';
    } catch(error) {
        status.textContent='保存できませんでした。';
    } finally {
        button.disabled=false;
    }
};

// --- Global State ---
var currentView = 'database';

// 代用カード検索用ステート
var substituteSearch = { 
    active: false, 
    targetCard: null, 
    criteria: 'params', 
    ownedOnly: false, 
    useBonus: false 
};

// 一覧と候補選択で配列やチェック状態を共有しない。
function createDbFilter() {
    return {
        text: '', rarity: { SSR: true, SR: true }, releaseTypes: [], ownedOnly: false, favoriteOnly: false,
        hasSkill: true, hasAbility: true, hasSpecial: true, saRarities: [], skillText: '', saDetail: emptySaDetail(),
        pos: [], style: [], nations: [], params: [], paramLogic: 'OR',
        basicSort: 'name', splitRarity: true, favoriteFirst: false, sortParams: [], useMyLevel: false, sortPos: [], sortStyle: [], sortNations: []
    };
}
var dbFilter = createDbFilter();
let ownershipDraft = null;
let saDetailDraft = null;

// 比較トレイ
var compareTray = []; 

// シミュレータ選択モード管理
var simSelectState = { active: false, slotIndex: null };

// 一括操作モード用
var isSelectMode = false;
var selectedKeys = new Set();

// 現在表示中のモーダルアイテム
var currentModalItem = null;
let catalogDetailReturn = null;
var currentViewLevel = 50; 
var compCardStates = []; 

// --- Initialization ---
window.onload = async () => {
    console.log("App initializing...");
    try {
        // LocalStorageからデータロード
        myCards = JSON.parse(localStorage.getItem('tra_my_cards') || '{}');
        profiles = JSON.parse(localStorage.getItem('tra_profiles') || '{}');
        
        // シミュレータ目標値のキャッシュ読込
        const cachedTarget = localStorage.getItem('tra_sim_target_pct');
        if (cachedTarget) {
            const el = document.getElementById('targetPct');
            const disp = document.getElementById('targetPctDisp');
            if(el && disp) {
                el.value = cachedTarget;
                disp.innerText = cachedTarget;
            }
        }

        // 初期モード設定
        if (typeof setAppMode === 'function') setAppMode('view');
        
        // --- スマホシミュレーター用 初期設定を追加 ---
        document.body.setAttribute('data-mobile-sim', 'manual');
        document.body.classList.add('sim-no-result');
        // ----------------------------------------

        // 初期ビュー設定
        switchView('database');

        // 初期化関数
        if(typeof renderProfileSelector === 'function') renderProfileSelector();
        if(typeof initStatInputs === 'function') initStatInputs();
        if(typeof initPosSelect === 'function') initPosSelect();
        if(typeof initEditors === 'function') initEditors();
        
        // PWA Service Worker登録 & 更新チェック
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('./sw.js').then(reg => {
                console.log('SW registered!', reg);
                // 更新が見つかった場合の処理
                reg.onupdatefound = () => {
                    const installingWorker = reg.installing;
                    installingWorker.onstatechange = () => {
                        if (installingWorker.state === 'installed') {
                            if (navigator.serviceWorker.controller) {
                                // 新しいコンテンツが利用可能。sw.jsでskipWaitingしているので、
                                // ここではユーザーに通知するか、自動リロードする。
                                console.log('New content is available; please refresh.');
                                // 今回はシンプルにリロードはユーザー任せ、あるいは次回の起動で適用
                            } else {
                                console.log('Content is cached for offline use.');
                            }
                        }
                    };
                };
            });
            
            // 新しいSWが制御を開始したらリロードする（即時更新のため）
            let refreshing;
            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (refreshing) return;
                window.location.reload();
                refreshing = true;
            });
        }

        // カードデータと公開お知らせを並行取得する。
        const announcementLoad = loadPublicAnnouncements();
        await fetchAllDB();
        
        // 新カードアナウンスのチェック
        if (typeof checkNewCards === 'function') checkNewCards();
        await announcementLoad;
        showUnreadAnnouncement();
        
        // --- Firebase Push通知 初期化 ---
        if (typeof firebase !== 'undefined' && typeof FIREBASE_CONFIG !== 'undefined') {
            try {
                // Firebaseの初期化
                if (!firebase.apps.length) {
                    firebase.initializeApp(FIREBASE_CONFIG);
                }
                const messaging = firebase.messaging();

                // ユーザーに通知の許可をリクエスト
                Notification.requestPermission().then((permission) => {
                    if (permission === 'granted') {
                        console.log('通知が許可されました。');
                        
                        // ★修正：既存の sw.js を明示的に指定してトークンを取得する
                        navigator.serviceWorker.ready.then((registration) => {
                            messaging.getToken({ 
                                vapidKey: FIREBASE_VAPID_KEY,
                                serviceWorkerRegistration: registration 
                            }).then((currentToken) => {
                                if (currentToken) {
                                    console.log('Firebase Token取得成功');
                                    // ★テスト用：取得したトークンをコピーできるように画面に表示する
                                    //prompt("【テスト用】Firebaseのトークンが取得できました。これをコピーして、Firebaseコンソールの「テストメッセージの送信」に貼り付けてください。", currentToken);
                                }
                            }).catch((err) => {
                                console.error('トークン取得エラー: ', err);
                                alert('通知の設定エラー(Token): ' + err.message);
                            });
                        });
                    }
                });

                // アプリを画面で開いている最中に通知を受信した時の処理
                messaging.onMessage((payload) => {
                    console.log('アプリ起動中に通知を受信: ', payload);
                    alert(`【お知らせ】\n${payload.notification.title}\n${payload.notification.body}`);
                });

            } catch(e) {
                console.warn("Firebase初期化エラー:", e);
            }
        }
        
        // 開発者ログイン状態チェック
        if (typeof checkDevLogin === 'function') checkDevLogin();

        // 初期モード設定
        if (typeof setAppMode === 'function') setAppMode('view');
        
        // 初期ビュー設定
        switchView('database'); 
        
        updateTrayUI();

        // --- モーダルオーバーレイの背景クリックで閉じる処理を一括登録 ---
        document.querySelectorAll('.modal-overlay, #profileModal, #cardModal').forEach(overlay => {
            overlay.addEventListener('click', function(e) {
                // オーバーレイの背景（黒い部分）自体がクリックされたか判定
                if (e.target === this) {
                    const closeBtn = this.querySelector('.btn-close');
                    const iconCloseBtn = this.querySelector('.modal-tab-header .icon-btn'); // フィルタモーダル等の×ボタン
                    
                    if (closeBtn && closeBtn.style.display !== 'none') {
                        closeBtn.click();
                    } else if (iconCloseBtn) {
                        iconCloseBtn.click();
                    } else if (this.id === 'filterModal') {
                        if (typeof closeFilterModal === 'function') closeFilterModal();
                    } else if (this.id === 'cardDetailModal') {
                        if (typeof closeCardDetailModal === 'function') closeCardDetailModal();
                    } else if (this.id === 'warningModal') {
                        if (typeof closeWarningModal === 'function') closeWarningModal();
                    } else if (this.id === 'newCardAnnounceModal') {
                        if (typeof closeNewCardAnnounceModal === 'function') closeNewCardAnnounceModal();
                    } else if (this.id === 'profileModal') {
                        if (typeof closeProfileModal === 'function') closeProfileModal();
                    } else if (this.id === 'cardModal') {
                        this.style.display = 'none';
                    } else if (this.id === 'infoAnnounceModal') {
                        if (typeof closeInfoAnnounceModal === 'function') closeInfoAnnounceModal();
                    }
                }
            });
        });

    } catch(e) {
        console.warn("初期化エラー:", e);
    }
};

// --- UI Navigation ---
window.toggleDrawer = () => {
    document.getElementById('appDrawer').classList.toggle('open');
    document.getElementById('drawerOverlay').classList.toggle('open');
};

function updateMainNavigation() {
    const mode = simSelectState.active ? 'candidate' : currentView === 'database' ? appMode : currentView;
    const titles = {view:'図鑑', mycards:'Mycards', sim:'シミュレーター', candidate:'カード選択',
        backup:'バックアップ', announcements:'お知らせ', 'admin-card':'カード管理', 'admin-skill':'スキル管理', 'admin-info':'お知らせ管理'};
    document.getElementById('databasePageTitle').textContent = titles[mode] || (appMode === 'mycards' ? 'Mycards' : '図鑑');
    document.querySelectorAll('#appDrawer [data-nav]').forEach(link =>
        link.classList.toggle('active', link.dataset.nav === mode));
}

function selectMainTab(mode) {
    if (ownershipDraft && !leaveOwnershipDraft()) return;
    if (isSelectMode) toggleSelectMode();
    if (simSelectState.active) cancelSimCardSelection();
    if (mode === 'sim') switchView('sim');
    else {
        setAppMode(mode);
        switchView('database');
    }
    window.scrollTo(0, 0);
}

window.switchView = (viewId) => {
    if (viewId.startsWith('admin-') && !devAuthenticated) { openDevModal(); return; }
    if (currentView === 'admin-card' && viewId !== 'admin-card' && cardOrderDraft && devAuthenticated) {
        if (orderSaving || !confirm('編集中の実装順を取り消しますか？')) return;
        cancelCardOrderEdit();
    }
    if (ownershipDraft && viewId !== 'database' && !leaveOwnershipDraft()) return;
    // コンテンツ切り替え
    document.querySelectorAll('.view-content').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.drawer-item').forEach(el => el.classList.remove('active'));
    
    const target = document.getElementById(`view-${viewId}`);
    if (target) target.classList.add('active');
    
    // ドロワーを閉じる
    document.getElementById('appDrawer').classList.remove('open');
    document.getElementById('drawerOverlay').classList.remove('open');
    
    currentView = viewId;
    document.body.setAttribute('data-view', viewId);
    
    // --- ヘッダーツール・トレイ・モード切替ボタンの表示制御 ---
    const tools = document.querySelector('.header-tools');
    const tray = document.getElementById('compareTray');
    updateMainNavigation();
    
    if (viewId === 'database') {
        // 図鑑モードのみ表示
        if(tools) tools.style.display = 'flex';
        if(tray) tray.style.display = isSelectMode || ownershipDraft || simSelectState.active ? 'none' : 'block';
        renderDatabase();
    } else {
        // それ以外は非表示
        if(tools) tools.style.display = 'none';
        if(tray) tray.style.display = 'none';
    }
    // -------------------------------------------------------
    
    // ビューに応じた初期化処理
    if(viewId === 'sim' && typeof updateCalc === 'function') updateCalc();
    if(viewId === 'admin-card' && typeof renderCardList === 'function') renderCardList();
    if(viewId === 'admin-skill' && typeof renderSAList === 'function') renderSAList();
    if(viewId === 'admin-credits') renderCreditEditor();
    if(viewId === 'announcements') {
        renderPublicAnnouncementList();
        loadPublicAnnouncements();
    }
    if(viewId === 'admin-info') {
        renderAnnouncementHistory();
        refreshAnnouncementHistory();
    }
};

window.setAppMode = (mode) => {
    if (isSelectMode || ownershipDraft) return;
    appMode = mode;
    updateMainNavigation();
    renderDatabase();
};

function updateCatalogTools() {
    const myMode = appMode === 'mycards' && !simSelectState.active;
    const editing = !!ownershipDraft || isSelectMode;
    document.getElementById('dbModeTools').hidden = !myMode || editing;
    const btn = document.getElementById('btnViewType');
    btn.style.display = myMode ? 'none' : 'inline-flex';
    btn.innerHTML = viewType === 'grid'
        ? '<i class="fa-solid fa-list" aria-hidden="true"></i> リスト表示'
        : '<i class="fa-solid fa-border-all" aria-hidden="true"></i> グリッド表示';
}
window.toggleViewType = () => {
    if (appMode === 'mycards' && !simSelectState.active) return;
    viewType = viewType === 'grid' ? 'list' : 'grid';
    renderDatabase();
};

// --- Filter & Search Logic ---
window.filterDatabase = () => {
    const el = document.getElementById('globalSearch');
    const clrBtn = document.getElementById('searchClearBtn');
    
    if (el) {
        dbFilter.text = el.value;
        if(clrBtn) clrBtn.style.display = el.value.length > 0 ? 'block' : 'none';
        renderDatabase();
    }
};

window.clearSearch = () => {
    const el = document.getElementById('globalSearch');
    if(el) {
        el.value = '';
        filterDatabase();
        el.focus();
    }
};

function syncDbSearch() {
    document.getElementById('globalSearch').value = dbFilter.text;
    document.getElementById('searchClearBtn').style.display = dbFilter.text ? 'block' : 'none';
}

window.resetFilters = () => {
    dbFilter = createDbFilter();
    substituteSearch.active = false;
    syncDbSearch();
    if (document.getElementById('filterModal').style.display === 'flex') syncFilterControls();
    renderDatabase();
};

function simSortContext() {
    if (!selectedPos || !selectedStyle) return '育成条件でポジションとプレースタイルを設定してください。';
    const condition = document.querySelector('.cond-btn.active')?.textContent;
    return [selectedPos, selectedStyle, selectedNation, condition, '登録Lv'].filter(Boolean).join(' / ');
}

function renderActiveFilters(count) {
    const sim = simSelectState.active;
    const f = dbFilter;
    document.getElementById('dbResultCount').textContent = count + '件';
    const context = document.getElementById('dbContext');
    context.textContent = sim ? '所持カード ・ ' + simSortContext()
        : ownershipDraft ? '所持状況設定中' : isSelectMode ? '一括選択中' : appMode === 'mycards' ? '所持・育成管理' : '';
    if (sim && (!selectedPos || !selectedStyle)) {
        const link = document.createElement('button');
        link.className = 'btn btn-sm';
        link.textContent = '育成条件へ';
        link.onclick = () => {
            cancelSimCardSelection();
            document.getElementById('inputContentArea').style.display = 'block';
            expandSelection();
            window.scrollTo(0, 0);
        };
        context.appendChild(link);
    }

    const chips = document.getElementById('dbFilterChips');
    chips.replaceChildren();
    const chip = (label, clear) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tag';
        btn.textContent = label + ' ×';
        btn.setAttribute('aria-label', label + ' を解除');
        btn.onclick = () => {
            clear();
            syncDbSearch();
            renderDatabase();
        };
        chips.appendChild(btn);
    };
    const choices = (field, label) => f[field].forEach(value => {
        chip(label(value), () => { f[field] = f[field].filter(v => v !== value); });
    });

    if (substituteSearch.active && substituteSearch.targetCard) {
        const s = substituteSearch;
        const kind = s.criteria === 'params' ? 'パラメータ' : s.criteria === 'skills' ? 'スキル/アビ' : '特殊効果';
        chip(`代用検索 ${s.targetCard.original.name}（${kind}）`, () => {
            s.active = false;
            s.targetCard = null;
        });
        if (s.ownedOnly) chip('代用・所持のみ', () => s.ownedOnly = false);
        if (s.useBonus && s.criteria === 'params') chip('代用・ボーナス込み', () => s.useBonus = false);
    }
    if (f.text) chip('検索 ' + f.text, () => f.text = '');
    for (const rarity of ['SSR', 'SR']) {
        if (!f.rarity[rarity]) chip(rarity + '除外', () => f.rarity[rarity] = true);
    }
    if (f.ownedOnly && !ownershipDraft) chip('所持のみ', () => f.ownedOnly = false);
    if (f.favoriteOnly) chip('お気に入り', () => f.favoriteOnly = false);
    choices('releaseTypes', t => RELEASE_LABELS[t]);
    if (!f.hasSkill) chip('スキル除外', () => f.hasSkill = true);
    if (!f.hasAbility) chip('アビリティ除外', () => f.hasAbility = true);
    if (!f.hasSpecial) chip('覚醒Pt除外', () => f.hasSpecial = true);
    if (f.skillText) chip('スキル ' + f.skillText, () => f.skillText = '');
    choices('saRarities', r => 'スキル・アビ ' + CARD_SA_LABELS[r]);
    if (f.saDetail.active) {
        if (f.saDetail.type !== 'all') chip(f.saDetail.type === 'skill' ? 'スキルのみ' : 'アビリティのみ', () => {
            f.saDetail = emptySaDetail();
        });
        for (const field of ['skillTypes','conditions','induced','targetStats']) for (const value of f.saDetail[field]) {
            chip(field === 'induced' ? '誘発 '+value : value, () => {
                f.saDetail[field] = f.saDetail[field].filter(v => v !== value);
                refreshSaDetailActive(f.saDetail);
            });
        }
    }
    choices('pos', p => p + 'ボーナス');
    choices('style', s => s + 'ボーナス');
    choices('nations', n => n + 'ボーナス');
    choices('params', p => f.params.length > 1 ? f.paramLogic + ' ' + p : p);
    if (f.basicSort !== 'name') chip(document.getElementById('s_' + f.basicSort).labels[0].textContent, () => f.basicSort = 'name');
    choices('sortParams', p => '合計 ' + p);
    if (f.useMyLevel) chip('登録Lv参照', () => f.useMyLevel = false);
    choices('sortPos', p => '計算 ' + p);
    choices('sortStyle', s => '計算 ' + s);
    choices('sortNations', n => '計算 ' + n);

    document.getElementById('dbEmpty').hidden = count !== 0;
    document.getElementById('dbEmptyText').textContent = sim && !chips.childElementCount
        ? 'Mycardsで所持カードを登録してください。' : '条件に合うカードがありません。';
}

// 絞り込みの条件とは独立して、可能な組み合わせだけを一度ずつ評価する。
function sortBonusPairs() {
    if (simSelectState.active) return [[selectedPos, selectedStyle, selectedNation]];
    const { sortPos, sortStyle } = dbFilter;
    const pairs = [];
    for (const pos of sortPos) {
        const matches = sortStyle.filter(style => POS_MAP[pos].includes(style));
        if (!matches.length) pairs.push([pos, null]);
        for (const style of matches) pairs.push([pos, style]);
    }
    for (const style of sortStyle) {
        if (!sortPos.some(pos => POS_MAP[pos].includes(style))) pairs.push([null, style]);
    }
    return (pairs.length ? pairs : [[null, null]]).flatMap(pair =>
        (dbFilter.sortNations.length ? dbFilter.sortNations : [null]).map(nation => [...pair, nation]));
}

function scoreDatabaseCard(card, owned, registeredLevel, pairs) {
    const result = { sortScore: 0, sortLabel: '', totalGain: null };
    const sim = simSelectState.active;
    const byOverall = sim && dbFilter.basicSort === 'ovr';
    if (substituteSearch.active || (!dbFilter.sortParams.length && !byOverall)) return result;
    if (sim && (!selectedPos || !selectedStyle)) return result;
    if (dbFilter.useMyLevel && !owned) {
        result.sortLabel = '未所持';
        return result;
    }

    const max = card.rarity === 'SSR' ? 50 : 45;
    const level = sim ? (parseInt(registeredLevel) || max)
        : dbFilter.useMyLevel ? (parseInt(registeredLevel) || 1) : max;
    const condition = sim ? parseFloat(document.getElementById('conditionMod').value) : 1;
    const ignored = sim ? (selectedPos === 'GK' ? DEF_STATS : GK_STATS) : [];
    // 旧形式は bonuses がないときだけ使う。重複した同じ条件・率の行は試算時に一つにする。
    let bonuses = card.bonuses?.length ? card.bonuses : [{ type: card.bonus_type, value: card.bonus_value }];
    if (!sim && bonuses.length > 1) {
        const unique = bonuses.filter((b, i) => bonuses.findIndex(v => v.type === b.type && v.value === b.value) === i);
        if (unique.length !== bonuses.length) {
            bonuses = unique;
            card = { ...card, bonuses };
        }
    }
    for (const [pos, style, nation] of pairs) {
        const stats = getCardStatsAtLevel(card, level, pos, style, condition, nation);
        const score = dbFilter.sortParams.reduce((sum, stat) => sum + (ignored.includes(stat) ? 0 : stats[stat] || 0), 0);
        if (byOverall) result.totalGain = getSimOverallGain(stats, pos, style);
        if (!result.sortLabel || score > result.sortScore) {
            result.sortScore = score;
            const valid = [pos, ...(POS_BONUS_MAPPING[pos] || []), style, nation].filter(Boolean);
            const applied = bonuses.filter(b => valid.includes(b.type)).map(b => b.type);
            result.sortLabel = applied.join('・') || 'ボーナスなし';
        }
    }
    return result;
}

window.renderDatabase = () => {
    const grid = document.getElementById('dbGrid');
    if(!grid) return;
    
    grid.innerHTML = '';
    const vType = appMode === 'mycards' && !simSelectState.active ? 'grid' : viewType;
    grid.className = (vType === 'grid') ? 'card-grid-visual' : 'card-grid-list';
    
    const currentMode = (typeof appMode !== 'undefined') ? appMode : 'view';
    document.body.setAttribute('data-app-mode', currentMode);
    document.body.setAttribute('data-select-mode', isSelectMode);
    document.body.toggleAttribute('data-ownership-mode', !!ownershipDraft);
    updateCatalogTools();

    const pairs = sortBonusPairs();

    const list = cardsDB.map((card, idx) => {
        const key = card.name + "_" + card.title;
        const userData = myCards[key] || {};
        const isOwned = !!userData.owned;
        const isFav = !!userData.favorite;
        
        // Filter Checks
        if (dbFilter.text) {
            const search = dbFilter.text.toLowerCase();
            if (!card.name.toLowerCase().includes(search) && !card.title.toLowerCase().includes(search)) return null;
        }
        if (!dbFilter.rarity[card.rarity]) return null;
        if (dbFilter.favoriteOnly && !isFav) return null;
        if ((simSelectState.active || dbFilter.ownedOnly && !ownershipDraft) && !isOwned) return null;
        if (dbFilter.releaseTypes.length && !dbFilter.releaseTypes.includes(getReleaseType(card))) return null;

        // 旧形式の名前だけの参照も、表示と同じ区分・レアリティで判定する。
        if (!dbFilter.hasSpecial && card.special_effects?.some(se => se.type === '覚醒Pt')) return null;
        if (!dbFilter.hasSkill || !dbFilter.hasAbility || dbFilter.saRarities.length || dbFilter.skillText) {
            const learned = (card.abilities || []).map(ref => resolveCardSA(card, ref));
            if (!dbFilter.hasSkill && learned.some(a => a.isSkill)) return null;
            if (!dbFilter.hasAbility && learned.some(a => a.isAbility)) return null;
            if (dbFilter.saRarities.length && !learned.some(a => dbFilter.saRarities.includes(a.rarity))) return null;
            if (dbFilter.skillText && !learned.some(a => a.name.toLowerCase().includes(dbFilter.skillText))) return null;
        }

        if (!checkCardMatchesSaDetail(card, dbFilter.saDetail, dbFilter.saRarities)) return null;

        if (dbFilter.pos.length > 0 || dbFilter.style.length > 0 || dbFilter.nations.length > 0) {
            let isMatch = false;
            const cBonuses = [];
            if(card.bonuses) card.bonuses.forEach(b => cBonuses.push(b.type));
            if(card.bonus_type) cBonuses.push(card.bonus_type);

            if (dbFilter.pos.length > 0) {
                isMatch = dbFilter.pos.some(p => {
                    let targets = [p];
                    if (typeof POS_BONUS_MAPPING !== 'undefined' && POS_BONUS_MAPPING[p]) targets = targets.concat(POS_BONUS_MAPPING[p]);
                    return cBonuses.some(cb => targets.includes(cb));
                });
            }
            if (!isMatch && dbFilter.style.length > 0) {
                isMatch = dbFilter.style.some(s => cBonuses.includes(s));
            }
            if (!isMatch) isMatch = dbFilter.nations.some(nation => cBonuses.includes(nation));
            if (!isMatch) return null;
        }

        if (dbFilter.params.length > 0) {
            const stats = getCardStatsAtLevel(card, 50, null, null, 1.0);
            let matchCount = 0;
            dbFilter.params.forEach(p => { if((stats[p]||0) > 0) matchCount++; });
            if (dbFilter.paramLogic === 'AND') { if (matchCount < dbFilter.params.length) return null; }
            else { if (matchCount === 0) return null; }
        }

        let substScore = 0;

        if (substituteSearch.active && substituteSearch.targetCard) {
            if (substituteSearch.ownedOnly && !isOwned) return null;
            if (key === substituteSearch.targetCard.key) return null;

            const targetObj = { original: card, key: key, level: (userData.level || (card.rarity==='SSR'?50:45)) };
            substScore = calculateSubstituteScore(substituteSearch.targetCard, targetObj, substituteSearch.criteria, substituteSearch.useBonus);
            
            if (substScore <= 0) return null;
        }
        return {
            original: card, idx, key, isFav, isOwned, substScore, level: (userData.level || 1),
            ...scoreDatabaseCard(card, isOwned, userData.level, pairs)
        };
    }).filter(item => item !== null);

    list.sort((a, b) => {
        if (dbFilter.favoriteFirst && a.isFav !== b.isFav) return b.isFav - a.isFav;
        if (dbFilter.splitRarity && a.original.rarity !== b.original.rarity) return a.original.rarity === 'SSR' ? -1 : 1;
        if (substituteSearch.active) return b.substScore - a.substScore;
        if (a.sortScore !== b.sortScore) return b.sortScore - a.sortScore;
        if (dbFilter.basicSort === 'name') {
            return getCardReading(a.original).localeCompare(getCardReading(b.original), 'ja') || a.idx - b.idx;
        }
        if (dbFilter.basicSort === 'order') {
            return getImplementationOrder(b.original, b.idx) - getImplementationOrder(a.original, a.idx) || a.idx - b.idx;
        }
        if (dbFilter.basicSort === 'ovr' && a.totalGain !== b.totalGain) return b.totalGain - a.totalGain;
        if (currentMode === 'mycards' && a.isOwned !== b.isOwned) return b.isOwned - a.isOwned;
        return a.original.name.localeCompare(b.original.name, 'ja');
    });

    window.lastRenderedItems = list;
    renderActiveFilters(list.length);
    
    // 一覧の順位は現在表示対象の全カードに対し、表示するステータスと同じLvで算出する。
    if (vType === 'list') {
        list.forEach(item => {
            const level = simSelectState.active ? item.level : (item.original.rarity === 'SSR' ? 50 : 45);
            item.listStats = getCardStatsAtLevel(item.original, level, null, null, 1.0);
        });
    }
    const showFavoriteGroups = dbFilter.favoriteFirst && list.some(item=>item.isFav) && list.some(item=>!item.isFav);
    const showRarityGroups = dbFilter.splitRarity && list.some(item=>item.original.rarity==='SSR') && list.some(item=>item.original.rarity==='SR');
    const groupFor = item => [
        showFavoriteGroups ? (item.isFav ? '♡ お気に入り' : 'その他') : '',
        showRarityGroups ? item.original.rarity : ''
    ].filter(Boolean).join(' ・ ');
    const groupCounts = list.reduce((counts,item)=>{
        const label = groupFor(item);
        counts[label]=(counts[label]||0)+1;
        return counts;
    },{});
    let lastGroup = null;
    list.forEach(item => {
        const c = item.original;
        const group = groupFor(item);
        if (group && group !== lastGroup) {
            const heading = document.createElement('div');
            heading.className = 'db-rarity-heading';
            heading.textContent = group+' ・ '+groupCounts[group]+'枚';
            grid.appendChild(heading);
            lastGroup = group;
        }
        const imgPath = `img/cards/${c.name}_${c.title}.png`;
        const el = document.createElement('div');
        
        const isSelected = isSelectMode && selectedKeys.has(item.key);
        el.className = `db-card ${item.isFav ? 'fav' : ''} ${item.isOwned ? 'owned' : 'unowned'} ${isSelected ? 'bulk-selected' : ''}`;
        
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        el.onkeydown = event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                el.click();
            }
        };

        const drag = simSelectState.active || isSelectMode || ownershipDraft ? 'draggable="false"' : `draggable="true" data-compare-index="${item.idx}"`;
        const image = `<img src="${escapeHtml(imgPath)}" class="db-card-img" alt="" ${drag} loading="lazy" onerror="this.onerror=null;this.src='https://placehold.jp/333333/ffffff/300x400.png?text=No+Img'">`;
        const saved = ownershipDraft?.get(item.key) || {owned:item.isOwned, level:item.level};
        const owned = !!saved.owned;
        const stage = renderLimitBreak(c.rarity, owned, saved.level);
        const badges = `<span class="badge ${c.rarity}">${c.rarity}</span><span class="badge release-badge">${RELEASE_LABELS[getReleaseType(c)]}</span>`;
        const gridRelease = getReleaseType(c) === 'permanent' ? '' : `<span class="badge release-badge">${RELEASE_LABELS[getReleaseType(c)]}</span>`;
        const score = renderCardScore(item);
        const mainStyle = getCardMainStyle(c);
        const styleIcon = renderCatalogStyleIcon(mainStyle);
        const catalogGrid = currentMode === 'view' && !simSelectState.active;
        if (vType === 'grid') {
            el.innerHTML = `
                <div class="db-image-wrap">${image}
                    <div class="fav-icon" aria-label="お気に入り"><i class="fa-solid fa-heart" aria-hidden="true"></i></div>
                    ${catalogGrid ? '' : `<div class="grid-release">${gridRelease}</div>`}
                    ${ownershipDraft ? '<div class="ownership-overlay"></div>' : ''}
                </div>
                <div class="db-info">
                    <div class="db-name" title="${escapeHtml(c.name+c.title)}">${escapeHtml(c.name)}</div>
                    ${catalogGrid ? `<div class="catalog-grid-meta"><span class="grid-type ${getReleaseType(c)}">${RELEASE_LABELS[getReleaseType(c)]}</span>${styleIcon}<span class="catalog-owned ${owned?'is-owned':''}">${owned?'所持':'未所持'}</span></div>` :
                        `<div class="grid-ownership">${stage}${owned ? `<span class="card-level">Lv${Number(saved.level)}</span>` : ''}</div>`}
                    ${score}
                </div>
            `;
            if (ownershipDraft) updateOwnershipTile(el, item);
        } else {
            const stats = item.listStats;
            const topStats = Object.entries(stats).sort(([,a],[,b]) => b-a).slice(0,3)
                .map(([k,v]) => {
                    const rank = 1 + list.filter(other=>(other.listStats[k]||0)>v).length;
                    return `<span>${escapeHtml(k)} <b>${(v/10).toFixed(1)}</b> <small class="filtered-rank">${rank}位</small></span>`;
                }).join('');
            const learned = (c.abilities || []).map(ref => {
                const {name, rarity, isSkill} = resolveCardSA(c, ref);
                return `<span class="catalog-sa"><span class="sa-badge sa-${escapeHtml(rarity.toLowerCase())}">${isSkill ? 'S' : 'A'}・${CARD_SA_LABELS[rarity]}</span>${escapeHtml(name)}</span>`;
            });
            const effects = Object.entries(stats._special_effects).map(([k,v]) => `<span class="catalog-effect">${escapeHtml(k)} +${v/10}</span>`).join('');
            el.innerHTML = `
                <div class="list-card-picture">${image}${item.isFav ? '<div class="list-heart" aria-label="お気に入り">♡</div>' : ''}</div>
                <div class="db-info">
                    <div class="list-name-row"><div class="list-name">${escapeHtml(c.name)}</div>
                        <span class="list-owned-state ${owned?'is-owned':''}">${owned?'所持':'未所持'}</span></div>
                    <div class="list-title">${escapeHtml(c.title)}</div>
                    <div class="catalog-line">${badges} ${styleIcon}
                        ${learned.slice(0,2).join('')}${learned.length>2 ? `<span>+${learned.length-2}件</span>` : ''}
                    </div>
                    <div class="catalog-line catalog-bonuses" aria-label="ボーナス">${renderCardBonuses(c, true, true)}${effects}</div>
                    <div class="list-stats" aria-label="絞り込み内のステータス順位">${topStats}</div>
                    ${score}
                </div>
            `;
        }
        el.dataset.cardKey = item.key;
        if (isSelectMode) el.setAttribute('aria-pressed', String(isSelected));
        if (!ownershipDraft && vType === 'grid') {
            const currentStage = inventoryStage(c.rarity, saved);
            const state = catalogGrid ? (owned ? '所持' : '未所持') : currentStage < 0 ? '未所持' : currentStage === 4 ? '完凸' : currentStage + '凸';
            el.setAttribute('aria-label', [c.name,c.title,c.rarity,RELEASE_LABELS[getReleaseType(c)],state,
                catalogGrid ? mainStyle : owned ? 'Lv'+saved.level : ''].filter(Boolean).join(' '));
        }
        el.onclick = (event) => {
            if (ownershipDraft) { changeOwnershipTile(el, item, event); return; }
            if (simSelectState.active) {
                const modalItem = { original: c, key: item.key, isOwned: true, level: item.level };
                openMyCardDetailModal(modalItem, true);
                return;
            }
            if (isSelectMode) {
                toggleBulkSelect(item.key);
            } else {
                if (currentMode === 'mycards') openMyCardDetailModal(item);
                else openViewDetailModal(item);
            }
        };
        grid.appendChild(el);
    });
};

const CARD_SA_LABELS = { Rainbow: '虹', Gold: '金', Silver: '銀', Bronze: '銅' };

// 旧形式はカードのレアリティを優先し、該当しなければ openSaModal と同様に名前で照合。
function resolveCardSA(card, ref) {
    const name = ref?.name ?? ref;
    const rarity = ref?.rarity || (card.rarity === 'SSR' ? 'Gold' : 'Silver');
    let skill = skillsDB.find(s => s.name === name && s.rarity === rarity);
    let ability = abilitiesDB.find(a => a.name === name && a.rarity === rarity);
    if (!skill && !ability) {
        skill = skillsDB.find(s => s.name === name);
        ability = abilitiesDB.find(a => a.name === name);
    }
    return {name, rarity: ref?.rarity || skill?.rarity || ability?.rarity || rarity, isSkill: !!skill, isAbility: !!ability};
}

function renderCatalogStyleIcon(style) {
    const code = STYLE_ICONS[style];
    return code ? `<img class="catalog-style-icon" src="img/styles/${code}.png" alt="${escapeHtml(style)}" title="${escapeHtml(style)}">` :
        '<span class="catalog-style-empty" title="プレースタイル未設定">—</span>';
}

function renderLimitBreak(rarity, owned, level, detail = false) {
    // 登録Lvで必要となる最小段階。スキルLvの境界とは異なる。
    const stage = Math.max(0, inventoryStage(rarity, {owned, level}));
    const label = owned ? ['無凸', '1凸', '2凸', '3凸', detail ? '4凸（完凸）' : '完凸'][stage] : '未所持';
    const squares = [0, 1, 2, 3].map(i => `<i class="${i < stage ? 'filled' : ''}"></i>`).join('');
    return `<span class="limit-break"><span class="limit-squares" aria-hidden="true">${squares}</span>
        <span>${label}</span>${owned && detail ? '<small>Lvから推定</small>' : ''}</span>`;
}

function renderCardScore(item) {
    if (substituteSearch.active) return `<div class="card-score">一致率 ${item.substScore.toFixed(1)}%</div>`;
    const scores = [];
    if (dbFilter.sortParams.length) scores.push(`合計 ${(item.sortScore/10).toFixed(1)}`);
    if (item.totalGain != null) scores.push(`総合値 +${item.totalGain}`);
    if (!scores.length) return '';
    return `<div class="card-score">${scores.join(' ／ ')}<span>${escapeHtml(item.sortLabel || '')}</span></div>`;
}

function renderCardBonuses(card, showIcons = false, compact = false) {
    const bonuses = card.bonuses?.length ? card.bonuses :
        (card.bonus_type ? [{type: card.bonus_type, value: card.bonus_value}] : []);
    return bonuses.map(({type, value}) => {
        const icon = showIcons && STYLE_ICONS[type];
        return `<span class="card-bonus">${icon ? `<img alt="${compact ? escapeHtml(type) : ''}" title="${escapeHtml(type)}" src="img/styles/${icon}.png" onerror="this.remove()">` : ''}
            ${compact && icon ? '' : escapeHtml(type)} <strong>+${Number(value || 0)}%</strong></span>`;
    }).join(' ') || 'なし';
}

function renderCardSkills(card, level) {
    const skillLv = getSkillLevelFromCardLevel(card.rarity, level);
    return (card.abilities || []).map(ref => {
        const {name, rarity, isSkill} = resolveCardSA(card, ref);
        return `<button class="modal-skill-row" data-name="${escapeHtml(name)}" data-rarity="${escapeHtml(rarity)}"
                onclick="openSaModal(this.dataset.name, this.dataset.rarity, ${skillLv})">
            <span class="sa-badge sa-${escapeHtml(rarity.toLowerCase())}">${isSkill ? 'S' : 'A'}・${CARD_SA_LABELS[rarity]}</span>
            <span>${escapeHtml(name)}</span>
            <span class="modal-skill-lv">Lv.${skillLv}</span>
        </button>`;
    }).join('');
}

function renderDetailCardInfo(c, level) {
    return `
        <div class="detail-card-info">
            <div class="card-img-container">
                <img src="img/cards/${escapeHtml(c.name)}_${escapeHtml(c.title)}.png" alt="" onerror="this.onerror=null;this.src='https://placehold.jp/100x133.png?text=NoImg'">
            </div>
            <div>
                <strong>${escapeHtml(c.name)}</strong> <span class="badge release-badge">${RELEASE_LABELS[getReleaseType(c)]}</span>
                <div class="detail-card-title">${escapeHtml(c.title)}</div>
                <div id="cdmSkills">${renderCardSkills(c, level)}</div>
                <div class="detail-bonuses">ボーナス ${renderCardBonuses(c, true)}</div>
            </div>
        </div>`;
}

function renderDetailFooter(myMode) {
    const footer = document.querySelector('#cardDetailModal .modal-footer');
    footer.innerHTML = `
        <button class="btn btn-icon" id="btnFav" aria-label="お気に入り" onclick="${myMode ? 'toggleMyCardFavFromModal(this)' : 'toggleDetailFav()'}"></button>
        <button class="btn btn-icon" onclick="openSubstituteModal()"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> 代用検索</button>
        <button class="btn btn-icon" onclick="addToTrayFromDetail()"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i> 比較に追加</button>
        ${myMode ? '' : '<button class="btn btn-icon" id="btnOwned" onclick="editOwnershipFromCatalog()"></button>'}
    `;
    updateDetailButtons();
}


// --- MyCards Modal ---
window.openMyCardDetailModal = (item, fromSim = false) => {
    currentModalItem = item;
    const c = item.original;
    const userData = myCards[item.key] || { owned: false, level: 1, favorite: false };
    
    const modal = document.getElementById('cardDetailModal');
    if (!modal) return;
    modal.classList.add('mycards-mode');
    
    document.getElementById('cdmTitle').innerText = `[${c.rarity}] ${c.name}`;
    renderMyCardModalBody(userData, fromSim);
    // --- 4. シミュレータからの呼び出し時のフッター制御 ---
    const footer = modal.querySelector('.modal-footer');
    if (fromSim) {
        footer.innerHTML = `
            <button class="btn btn-accent" style="width:100%; font-size:1.1rem; padding:12px;" onclick="setSimSlotFromModal()">
                <i class="fa-solid fa-check" aria-hidden="true"></i> このカードをセット
            </button>
        `;
    } 
    // ---------------------------------------------------
    
    document.getElementById('cdmBody').scrollTop = 0;
    modal.style.display = 'flex';
    modal.querySelector('.btn-close').focus({preventScroll: true});
};

window.renderMyCardModalBody = (userData, fromSim = false) => {
    if (!currentModalItem) return;
    const c = currentModalItem.original;
    const currentLevel = parseInt(userData.level) || 1;
    const maxLevel = c.rarity === 'SSR' ? 50 : 45;
    const stats = getCardStatsAtLevel(c, currentLevel, null, null, 1.0);

    const levels = (c.rarity === 'SSR') ? [30, 35, 40, 45, 50] : [25, 30, 35, 40, 45];
    const labels = ["無凸", "1凸", "2凸", "3凸", "完凸"];
    
    let presetBtns = '<div class="level-btn-group">';
    levels.forEach((lvl, idx) => {
        const active = (lvl === currentLevel) ? 'active' : '';
        presetBtns += `<button class="lvl-btn ${active}" data-lvl="${lvl}" onclick="updateMyCardLevel(${lvl})">${labels[idx]}<br>(${lvl})</button>`;
    });
    presetBtns += '</div>';

    const body = document.getElementById('cdmBody');
    body.innerHTML = `
        ${renderDetailCardInfo(c, currentLevel)}
        <div id="levelControlArea" class="level-slider-container">
            <div class="level-control-row">
                <label for="mcLevelSlider">レベル設定</label>
                ${fromSim ? '' : `<button id="btnToggleOwnFooter" class="btn btn-sm btn-primary" aria-pressed="${!!userData.owned}" onclick="toggleMyCardOwnedFromModal()">
                    <i class="fa-solid ${userData.owned ? 'fa-check' : 'fa-plus'}"></i>
                    <span id="btnToggleOwnText">${userData.owned ? '所持' : '未所持'}</span>
                </button>`}
            </div>
            <fieldset ${userData.owned ? '' : 'disabled'}>
                ${presetBtns}
                <div class="level-range-heading"><span class="level-display">Lv.<span id="mcLevelVal">${currentLevel}</span></span></div>
                <input type="range" id="mcLevelSlider" class="level-slider" aria-label="カードレベル" min="1" max="${maxLevel}" value="${currentLevel}" oninput="updateMyCardLevel(this.value, true)" onchange="saveInv(); renderDatabase()">
            </fieldset>
        </div>
        <div style="background:#0f172a; padding:10px; border-radius:6px; border:1px solid #333;">
            <div class="detail-rank-header">
                <div class="detail-rank-controls">
                    <button class="btn btn-sm" style="width:auto; background:#1e293b; color:#ccc; border:1px solid #444; padding:4px 8px;" id="rankGroupBtn" onclick="toggleRankGroup()">[ 全カード ]</button>
                    <span id="rankTotalCount" style="font-size:0.7rem; color:#94a3b8;"></span>
                </div>
                <label style="font-size:0.7rem; color:#ccc; cursor:pointer;"><input type="checkbox" id="rankBonusCheck" onchange="toggleRankBonus(this.checked)" ${currentRankUseBonus ? 'checked' : ''}> ボーナスを含める</label>
            </div>
            <div id="mcTotalStat" style="font-size:0.8rem; font-weight:bold; color:var(--primary); margin-bottom:5px; text-align:right;"></div>
            <div class="stat-grid" id="mcStatGrid">${renderStatGridHTML(c.stats, stats, currentModalItem.key, c)}</div>
            <div id="mcSpecialEffects">${renderSpecialEffectsHTML(stats._special_effects)}</div>
        </div>
    `;
    
    // 初回描画時の合計値セット
    let totalStat = 0;
    Object.keys(stats).forEach(k => { if([...STATS, ...GK_STATS].includes(k)) totalStat += stats[k]; });
    document.getElementById('mcTotalStat').innerText = `総合計: ${Math.round(totalStat / 10)}`;
    
    if (!fromSim && !catalogDetailReturn) renderDetailFooter(true);
    if (!fromSim && catalogDetailReturn) document.querySelector('#cardDetailModal .modal-footer').innerHTML = '<button class="btn btn-primary" onclick="closeCardDetailModal()">図鑑詳細へ戻る</button>';
    refreshDetailStatsDisplay(); // 初回描画時に分母をセット
};

window.updateMyCardLevel = (newLevel, isSliderInput = false) => {
    if (!currentModalItem) return;
    const level = parseInt(newLevel);
    const key = currentModalItem.key;
    const c = currentModalItem.original;
    
    if (!myCards[key]?.owned) return;
    myCards[key].level = level;
    currentModalItem.level = level;
    if (!isSliderInput) {
        saveInv();
        renderDatabase();
    }

    // DOM更新
    document.getElementById('mcLevelVal').innerText = level;
    document.getElementById('cdmSkills').innerHTML = renderCardSkills(c, level);
    const slider = document.getElementById('mcLevelSlider');
    if(slider && !isSliderInput) slider.value = level;

    const stats = getCardStatsAtLevel(c, level, null, null, 1.0);
    
    // 合計値再計算
    let totalStat = 0;
    Object.keys(stats).forEach(k => { if([...STATS, ...GK_STATS].includes(k)) totalStat += stats[k]; });
    const totalEl = document.getElementById('mcTotalStat');
    if(totalEl) totalEl.innerText = `総合計: ${Math.round(totalStat / 10)}`;

    document.getElementById('mcStatGrid').innerHTML = renderStatGridHTML(c.stats, stats, currentModalItem.key, c);
    const seDiv = document.getElementById('mcSpecialEffects');
    if(seDiv) seDiv.innerHTML = renderSpecialEffectsHTML(stats._special_effects);

    document.querySelectorAll('.lvl-btn').forEach(btn => {
        const btnLvl = parseInt(btn.dataset.lvl);
        if(btnLvl === level) btn.classList.add('active'); else btn.classList.remove('active');
    });
    refreshDetailStatsDisplay();
};

window.toggleMyCardOwnedFromModal = () => {
    if (!currentModalItem) return;
    const key = currentModalItem.key;
    if (!myCards[key]) myCards[key] = { level: (currentModalItem.original.rarity==='SSR'?50:45), favorite: false };
    
    const isNowOwned = !myCards[key].owned;
    myCards[key].owned = isNowOwned;
    saveInv();

    currentModalItem.isOwned = isNowOwned;
    currentModalItem.level = myCards[key].level;
    renderMyCardModalBody(myCards[key]);
    document.getElementById('btnToggleOwnFooter').focus({preventScroll: true});
    renderDatabase();
};

window.toggleMyCardFavFromModal = (element) => {
    if (!currentModalItem) return;
    const key = currentModalItem.key;
    if (!myCards[key]) myCards[key] = { level: 1, owned: false };
    myCards[key].favorite = !myCards[key].favorite;
    saveInv();
    currentModalItem.isFav = myCards[key].favorite;
    updateDetailButtons();
};

// --- View Modal (Old) & Common ---
window.openViewDetailModal = (item) => {
    currentModalItem = item;
    const c = item.original;
    currentViewLevel = c.rarity === 'SSR' ? 50 : 45;
    const modal = document.getElementById('cardDetailModal');
    if (!modal) return;
    
    modal.classList.remove('mycards-mode');
    document.getElementById('cdmTitle').innerText = `[${c.rarity}] ${c.name}`;
    
    renderViewModalBody();
    
    renderDetailFooter(false);
    document.getElementById('cdmBody').scrollTop = 0;
    modal.style.display = 'flex';
    modal.querySelector('.btn-close').focus({preventScroll: true});
};

window.renderViewModalBody = () => {
    if (!currentModalItem) return;
    const c = currentModalItem.original;
    const stats = getCardStatsAtLevel(c, currentViewLevel, null, null, 1.0);

    const levels = (c.rarity === 'SSR') ? [30, 35, 40, 45, 50] : [25, 30, 35, 40, 45];
    const labels = ["無凸", "1凸", "2凸", "3凸", "完凸"];
    
    let btnHtml = '<div class="level-btn-group">';
    levels.forEach((lvl, idx) => {
        const active = (lvl === currentViewLevel) ? 'active' : '';
        btnHtml += `<button class="lvl-btn ${active}" onclick="updateViewLevel(${lvl})">${labels[idx]}<br>(Lv${lvl})</button>`;
    });
    btnHtml += '</div>';

    document.getElementById('cdmBody').innerHTML = `
        ${renderDetailCardInfo(c, currentViewLevel)}
        ${btnHtml}
        <div style="background:#0f172a; padding:10px; border-radius:6px; border:1px solid #333;">
            <div class="detail-rank-header">
                <div class="detail-rank-controls">
                    <button class="btn btn-sm" style="width:auto; background:#1e293b; color:#ccc; border:1px solid #444; padding:4px 8px;" id="rankGroupBtn" onclick="toggleRankGroup()">[ 全カード ]</button>
                    <span id="rankTotalCount" style="font-size:0.7rem; color:#94a3b8;"></span>
                </div>
                <label style="font-size:0.7rem; color:#ccc; cursor:pointer;"><input type="checkbox" id="rankBonusCheck" onchange="toggleRankBonus(this.checked)" ${currentRankUseBonus ? 'checked' : ''}> ボーナスを含める</label>
            </div>
            <div style="font-size:0.8rem; font-weight:bold; color:var(--primary); margin-bottom:5px; text-align:right;">総合計: <span id="viewTotalStat"></span></div>
            <div class="stat-grid">${renderStatGridHTML(c.stats, stats, currentModalItem.key, c)}</div>
            <div id="viewSpecialEffects">${renderSpecialEffectsHTML(stats._special_effects)}</div>
        </div>
    `;
    
    // 合計値計算セット
    let totalStat = 0;
    Object.keys(stats).forEach(k => { if([...STATS, ...GK_STATS].includes(k)) totalStat += stats[k]; });
    document.getElementById('viewTotalStat').innerText = Math.round(totalStat / 10);

    refreshDetailStatsDisplay(); // 初回描画時に分母をセット
};

window.updateViewLevel = (lvl) => {
    currentViewLevel = lvl;
    renderViewModalBody();
};

window.editOwnershipFromCatalog = () => {
    if (!currentModalItem || catalogDetailReturn) return;
    catalogDetailReturn = {item:currentModalItem,level:currentViewLevel,scroll:document.getElementById('cdmBody').scrollTop};
    openMyCardDetailModal(currentModalItem);
};

window.closeCardDetailModal = () => {
    if (catalogDetailReturn) {
        const saved = catalogDetailReturn;
        catalogDetailReturn = null;
        openViewDetailModal(saved.item);
        currentViewLevel = saved.level;
        renderViewModalBody();
        document.getElementById('cdmBody').scrollTop = saved.scroll;
        return;
    }
    const modal = document.getElementById('cardDetailModal');
    if(modal) {
        modal.style.display = 'none';
        modal.classList.remove('mycards-mode');
        // Viewモード用に×ボタンを戻す
        const closeBtn = modal.querySelector('.modal-header .btn-close');
        if(closeBtn) closeBtn.style.display = 'block';
    }
    currentModalItem = null;
    renderDatabase();
};

function updateDetailButtons() {
    if (!currentModalItem) return;
    const saved = myCards[currentModalItem.key] || {};
    const btnFav = document.getElementById('btnFav');
    if(btnFav) {
        btnFav.setAttribute('aria-pressed', !!saved.favorite);
        btnFav.classList.toggle('active', !!saved.favorite);
        btnFav.innerHTML = saved.favorite ? '<i class="fa-solid fa-heart"></i> 登録中' : '<i class="fa-regular fa-heart"></i> お気に入り';
    }
    const btnOwned = document.getElementById('btnOwned');
    if(btnOwned) {
        const stage = inventoryStage(currentModalItem.original.rarity, saved);
        const label = stage < 0 ? '未所持' : stage === 4 ? '完凸' : stage === 0 ? '無凸' : stage + '凸';
        btnOwned.innerHTML = `<span>所持状況：${label}</span><small>タップで編集</small>`;
    }
}

window.toggleDetailFav = () => {
    if(!currentModalItem) return;
    const key = currentModalItem.key;
    if(!myCards[key]) myCards[key] = { owned: false, level: currentModalItem.original.rarity === 'SSR' ? 50 : 45 };
    myCards[key].favorite = !myCards[key].favorite;
    currentModalItem.isFav = myCards[key].favorite;
    saveInv(); updateDetailButtons();
};

window.toggleDetailOwned = () => {
    if(!currentModalItem) return;
    const key = currentModalItem.key;
    if(!myCards[key]) myCards[key] = { level: 50 };
    myCards[key].owned = !myCards[key].owned;
    currentModalItem.isOwned = myCards[key].owned;
    saveInv(); updateDetailButtons();
};

window.addToTrayFromDetail = () => {
    if(!currentModalItem) return;
    addToTray(currentModalItem.original);
    closeCardDetailModal();
    document.getElementById('trayToggle').focus({preventScroll: true});
};

// --- Helper Functions ---
function renderStatGridHTML(baseStats, currentStats, cardKey, cardOriginal) {
    let impStats = [];
    if (cardOriginal) {
        const pStyle = getCardMainStyle(cardOriginal);
        const styleIcon = STYLE_ICONS[pStyle];
        if (styleIcon && OVR_WEIGHTS[styleIcon]) {
            impStats = Object.keys(OVR_WEIGHTS[styleIcon]).filter(s => OVR_WEIGHTS[styleIcon][s] >= 20);
        }
    }

    const rankContext = cardKey && cardOriginal ? buildDetailRankContext(cardOriginal,currentRankGroup,currentRankUseBonus) : null;
    return Object.entries(baseStats || {}).map(([k,v]) => {
        const val = currentStats[k] ? (currentStats[k] / 10).toFixed(1) : '-';
        
        let rankStr = '';
        if (cardKey) {
            const rankData = getStatRank(cardKey, k, currentRankGroup, currentRankUseBonus, rankContext);
            if (rankData) {
                // 分母は外の変数にセットし、ここは「順位」のみ表示
                window.currentRankTotal = rankData.total;
                rankStr = `<span class="modal-stat-rank">${rankData.rank}位</span>`;
            } else if (currentRankGroup !== 'all') {
                rankStr = `<span class="modal-stat-rank" style="color:#666;">(未設定)</span>`;
            }
        }

        const isImp = impStats.includes(k);
        const impMark = isImp ? `<span style="color:#fbbf24; margin-right:2px;">★</span>` : '';
        const bgStyle = isImp ? 'background: rgba(145, 186, 250, 0.07);' : '';

        return `<div class="modal-stat-row" style="${bgStyle}">
            <div><span style="color:#aaa;">${impMark}${k}</span></div>
            <div class="modal-stat-val-wrap">
                <span style="font-weight:bold; color:#fff;">${val}</span>
                ${rankStr}
            </div>
        </div>`;
    }).join('');
}

function renderSpecialEffectsHTML(calculatedSE) {
    if (!calculatedSE || Object.keys(calculatedSE).length === 0) return '';
    let html = '<div style="margin-top:8px; border-top:1px dashed #334155; padding-top:8px;">';
    html += '<div style="font-size:0.7rem; color:#94a3b8; margin-bottom:4px;">特殊効果</div>';
    Object.entries(calculatedSE).forEach(([k, v]) => {
        html += `<div style="display:flex; justify-content:space-between; font-size:0.75rem;"><span style="color:#fbbf24;">${k}</span><span style="font-weight:bold; color:#fff;">${(v/10).toFixed(1)}</span></div>`;
    });
    html += '</div>';
    return html;
}
// --- Comparison (Same as before) ---
let compGlobalBonusOn = false;

window.toggleCompGlobalBonus = (isOn) => {
    compGlobalBonusOn = isOn;
    updateComparisonTable();
};

window.toggleCompCardBonus = (idx, bIdx, isOn) => {
    if(compGlobalBonusOn) return; // 一括ONの時は個別の操作を無視
    compCardStates[idx].activeBonuses[bIdx] = isOn;
    updateComparisonTable();
};

window.runComparison = () => {
    if(compareTray.length < 1) return alert("比較するカードを選択してください");
    compGlobalBonusOn = false; // 開くたびに一括ボーナスをOFFにリセット
    compCardStates = compareTray.map(c => {
        const state = { 
            id: c.name + "_" + c.title, 
            level: c.rarity === 'SSR' ? 50 : 45,
            activeBonuses: {} 
        };
        // 初期状態では全てのボーナスをOFFにする
        const bonusesList = [];
        if (c.bonuses && c.bonuses.length > 0) {
            c.bonuses.forEach(b => bonusesList.push(b));
        } else if (c.bonus_type) {
            bonusesList.push({ type: c.bonus_type, value: c.bonus_value || 0 });
        }
        bonusesList.forEach((_, i) => state.activeBonuses[i] = false);
        return state;
    });
    updateComparisonTable();
    document.getElementById('comparisonModal').style.display = 'flex';
};

// --- 比較モーダルフリック操作用 ---
let mobileCompIndex = 1;
let compTouchStartX = 0;

window.handleCompTouchStart = (e) => {
    compTouchStartX = e.changedTouches[0].screenX;
};
window.handleCompTouchEnd = (e) => {
    const isMobile = window.innerWidth <= 768;
    if (!isMobile || compareTray.length <= 2) return;
    
    const endX = e.changedTouches[0].screenX;
    const diff = endX - compTouchStartX;
    
    if (diff < -50) { // 左フリック（次へ）
        mobileCompIndex = (mobileCompIndex + 1 >= compareTray.length) ? 1 : mobileCompIndex + 1;
        updateComparisonTable();
    } else if (diff > 50) { // 右フリック（前へ）
        mobileCompIndex = (mobileCompIndex - 1 < 1) ? compareTray.length - 1 : mobileCompIndex - 1;
        updateComparisonTable();
    }
};

window.updateComparisonTable = () => {
    const table = document.getElementById('compTable');
    if(!table) return;
    table.innerHTML = '';
    
    const isMobile = window.innerWidth <= 768;

    // 表示するインデックスの決定
    let displayIndices = compareTray.map((_, i) => i);
    if (isMobile && compareTray.length > 1) {
        if (mobileCompIndex >= compareTray.length) mobileCompIndex = 1;
        displayIndices = [0, mobileCompIndex];
    }

    // メインスタイルの推定と重要項目抽出
    const baseC = compareTray[0];
    const mainStyle = baseC.play_style || (baseC.bonuses && baseC.bonuses.length > 0 ? baseC.bonuses[0].type : baseC.bonus_type);
    const styleIcon = STYLE_ICONS[mainStyle];
    let impStats = [];
    if (styleIcon && OVR_WEIGHTS[styleIcon]) {
        impStats = Object.keys(OVR_WEIGHTS[styleIcon]).filter(s => OVR_WEIGHTS[styleIcon][s] >= 20);
    }

    // ヘッダー生成（不要なUIには no-export クラスを付与）
    let thead = `<thead>
        <tr>
            <th style="min-width:120px;">
                <div class="no-export" style="display:flex; flex-direction:column; align-items:flex-start; gap:6px; font-size:0.75rem; color:var(--primary); font-weight:bold;">
                    <div>一括ボーナス</div>
                    <label class="toggle-switch">
                        <input type="checkbox" id="compGlobalBonus" ${compGlobalBonusOn ? 'checked' : ''} onchange="toggleCompGlobalBonus(this.checked)">
                        <span class="toggle-slider"></span>
                    </label>
                </div>
            </th>`;
            
    displayIndices.forEach(idx => {
        const c = compareTray[idx];
        const state = compCardStates[idx];
        const imgPath = `img/cards/${c.name}_${c.title}.png`;
        
        // --- 凸数ワンボタン化 ---
        const levels = c.rarity === 'SSR' ? [30,35,40,45,50] : [25,30,35,40,45];
        const labels = ["無凸", "1凸", "2凸", "3凸", "完凸"];
        const currentLvlIdx = levels.indexOf(state.level) !== -1 ? levels.indexOf(state.level) : 4;
        const nextLvlIdx = (currentLvlIdx + 1) % levels.length;
        const nextLvl = levels[nextLvlIdx];
        const currentLabel = labels[currentLvlIdx];

        let btnHtml = `<div class="comp-lvl-btns no-export" style="margin-bottom:4px;">
            <button class="btn btn-sm btn-primary" style="width:100%; padding:6px 0;" onclick="updateCompCardLevel(${idx}, ${nextLvl})">
                ${currentLabel} <i class="fa-solid fa-arrows-rotate"></i>
            </button>
        </div>
        <div class="export-only" style="font-size:0.7rem; color:#fbbf24; margin-bottom:4px;">${currentLabel}(Lv.${state.level})</div>`;
        
        // --- ボーナストグル ワンボタン化 ---
        const bonusesList = [];
        if (c.bonuses && c.bonuses.length > 0) {
            c.bonuses.forEach(b => bonusesList.push(b));
        } else if (c.bonus_type) {
            bonusesList.push({ type: c.bonus_type, value: c.bonus_value || 0 });
        }

        const disabled = compGlobalBonusOn ? 'disabled' : '';
        const opacity = compGlobalBonusOn ? '0.5' : '1';
        let bToggleHtml = `<div style="opacity:${opacity}; text-align:center;">`;
        
        if (bonusesList.length === 0) {
            bToggleHtml += `<div style="font-size:0.6rem; color:#94a3b8; padding:4px;">ボーナスなし</div>`;
        } else {
            bonusesList.forEach((b, bIdx) => {
                const isChecked = compGlobalBonusOn || state.activeBonuses[bIdx];
                const btnStyle = isChecked ? 'background:var(--primary); color:#000;' : 'background:#334155; color:#94a3b8; border:1px solid #475569;';
                const exportStyle = isChecked ? 'color:var(--primary); font-weight:bold;' : 'color:#94a3b8;';
                
                bToggleHtml += `
                    <div style="margin-bottom:4px;">
                        <button class="btn btn-sm no-export" style="width:100%; font-size:0.65rem; padding:6px 2px; line-height:1.2; ${btnStyle}" ${disabled} onclick="toggleCompCardBonus(${idx}, ${bIdx}, ${!isChecked})">
                            ${b.type}<br>+${b.value}%
                        </button>
                        <div class="export-only" style="font-size:0.65rem; ${exportStyle}">${b.type}+${b.value}%</div>
                    </div>
                `;
            });
        }
        bToggleHtml += `</div>`;

        let pageDot = '';
        if (isMobile && compareTray.length > 2 && idx !== 0) {
            pageDot = `<div class="no-export" style="font-size:0.6rem; color:#ccc; margin-top:4px;">${mobileCompIndex} / ${compareTray.length - 1} <i class="fa-solid fa-arrows-left-right"></i></div>`;
        }

        thead += `<th><div class="comp-card-header"><img src="${imgPath}" onerror="this.src='https://placehold.jp/50x65.png'"><div class="comp-card-name">${c.name}</div>${pageDot}<div class="comp-card-ctrl">${btnHtml}${bToggleHtml}</div></div></th>`;
    });
    thead += `</tr></thead>`;
    table.innerHTML += thead;

    // ステータス取得
    const cardStats = compareTray.map((c, idx) => {
        const state = compCardStates[idx];
        const rawStats = getCardStatsAtLevel(c, state.level, null, null, 1.0);
        const bonusesList = [];
        if (c.bonuses && c.bonuses.length > 0) {
            c.bonuses.forEach(b => bonusesList.push(b));
        } else if (c.bonus_type) {
            bonusesList.push({ type: c.bonus_type, value: c.bonus_value || 0 });
        }
        let bonusTotal = 0;
        let isAnyBonusActive = false;
        bonusesList.forEach((b, bIdx) => {
            if (compGlobalBonusOn || state.activeBonuses[bIdx]) {
                bonusTotal += b.value;
                isAnyBonusActive = true;
            }
        });
        if (!isAnyBonusActive) return rawStats; 
        
        const bonusMult = 1 + (bonusTotal / 100);
        const bonusStats = {};
        for(let s in rawStats) {
            if(s === '_special_effects') { bonusStats[s] = rawStats[s]; continue; }
            bonusStats[s] = Math.round(rawStats[s] * bonusMult);
        }
        return bonusStats;
    });

    let tbody = `<tbody>`;
    COMP_CATEGORIES.forEach(cat => {
        cat.stats.forEach(statName => {
            const isAllZero = displayIndices.every(idx => !(cardStats[idx][statName] > 0));
            if (isAllZero) return;

            const isImp = impStats.includes(statName);
            const rowBg = isImp ? 'background: rgba(145, 186, 250, 0.07);' : '';
            const impMark = isImp ? `<span style="color:#fbbf24; margin-right:2px;">★</span>` : '';

            let row = `<tr style="${rowBg}">`;
            const catBadge = `<span style="display:inline-block; width:34px; font-size:0.55rem; font-weight:bold; background:rgba(255,255,255,0.1); color:${cat.color}; text-align:center; border-radius:3px; margin-right:4px; padding:2px 0; border:1px solid ${cat.color};">${cat.label}</span>`;
            row += `<td style="text-align:left;"><div style="display:flex; align-items:center;">${catBadge} <span>${impMark}${statName}</span></div></td>`;
            
            let maxVal = -1;
            displayIndices.forEach(idx => { if((cardStats[idx][statName]||0) > maxVal) maxVal = cardStats[idx][statName]||0; });
            
            displayIndices.forEach((idx, loopCount) => {
                const val = cardStats[idx][statName] || 0;
                const classAttr = (val > 0 && val === maxVal) ? 'comp-val comp-win' : 'comp-val';
                let displayVal = val > 0 ? (val/10).toFixed(1) : '-';
                
                // モバイル一対一時の差分ハイライト
                if (isMobile && compareTray.length > 1 && loopCount === 1) {
                    const baseVal = cardStats[0][statName] || 0;
                    const diff = val - baseVal;
                    if (diff !== 0) {
                        const diffStr = diff > 0 ? `(+${(diff/10).toFixed(1)})` : `(${(diff/10).toFixed(1)})`;
                        const color = diff > 0 ? '#22c55e' : '#ef4444';
                        displayVal += ` <span style="font-size:0.65rem; color:${color}; margin-left:2px; display:inline-block;">${diffStr}</span>`;
                    }
                }
                
                row += `<td class="${classAttr}" style="${val===0?'color:#444;':''}">${displayVal}</td>`;
            });
            row += `</tr>`;
            tbody += row;
        });
    });
    
    // スキル行
    const skillBadge = `<span style="display:inline-block; width:34px; font-size:0.55rem; font-weight:bold; background:#334155; color:#fff; text-align:center; border-radius:3px; margin-right:4px; padding:2px 0;">SKL</span>`;
    tbody += `<tr><td style="text-align:left;"><div style="display:flex; align-items:center;">${skillBadge} <span>スキル</span></div></td>` + displayIndices.map(idx => {
        const c = compareTray[idx];
        const state = compCardStates[idx];
        const skillLv = getSkillLevelFromCardLevel(c.rarity, state.level);

        const skillHtml = (c.abilities||[]).map(s => {
            let name, rarity;
            if (typeof s === 'object' && s !== null) { name = s.name; rarity = s.rarity; } 
            else { name = s; rarity = (c.rarity === 'SSR') ? 'Gold' : 'Silver'; }
            
            const isSkill = !!skillsDB.find(k => k.name === name);
            const tagClass = isSkill ? 'tag-skill' : 'tag-ability';
const borderCol = rarity === 'Rainbow' ? '#ec4899' : (rarity === 'Silver' ? '#cbd5e1' : (rarity === 'Bronze' ? '#d97706' : '#fbbf24'));
            
            return `<div class="tag ${tagClass}" style="margin-bottom:3px; border-left:3px solid ${borderCol}; text-align:left; font-size:0.6rem; padding:2px 4px;">${name}</div>`;
        }).join('');
        return `<td style="vertical-align:top;">${skillHtml}</td>`;
    }).join('') + `</tr></tbody>`;
    
    table.innerHTML += tbody;
};

window.updateCompCardLevel = (idx, lvl) => { compCardStates[idx].level = lvl; updateComparisonTable(); };

// --- Tray & Misc ---
const trayPanel = document.getElementById('compareTray');

window.toggleTray = (open = !trayPanel.classList.contains('open')) => {
    trayPanel.classList.toggle('open', open);
    document.getElementById('trayContent').hidden = !open;
    document.getElementById('trayToggle').setAttribute('aria-expanded', String(open));
    document.getElementById('trayCount').textContent =
        `リストを${open ? '閉じる' : '開く'}（${compareTray.length}件）`;
};

window.addToTray = (card) => {
    toggleTray(false);
    if(compareTray.some(c => c.name === card.name && c.title === card.title)) return;
    if(compareTray.length >= 5) return alert("比較リストは最大5枚までです");
    compareTray.push(card);
    updateTrayUI();
};

function removeTrayCard(idx) {
    compareTray.splice(idx, 1);
    updateTrayUI();
    const buttons = trayPanel.querySelectorAll('.tray-remove');
    (buttons[Math.min(idx, buttons.length - 1)] || document.getElementById('trayToggle')).focus();
}

window.updateTrayUI = () => {
    const list = document.getElementById('trayList');
    const empty = !compareTray.length;
    document.getElementById('trayCompare').disabled = empty;
    document.getElementById('trayReset').disabled = empty;
    toggleTray(trayPanel.classList.contains('open'));
    list.innerHTML = '';
    if (empty) {
        list.innerHTML = '<div class="tray-placeholder">画像をドロップ、または詳細から追加</div>';
        return;
    }
    compareTray.forEach((c, idx) => {
        const div = document.createElement('div');
        div.className = 'tray-item';
        const key = c.name + '_' + c.title;
        const label = escapeHtml(c.name + c.title);
        div.innerHTML = `
            <button class="tray-detail" draggable="true" data-tray-index="${idx}" title="${label}" aria-label="${label}の詳細">
                <img draggable="false" src="img/cards/${escapeHtml(key)}.png" alt="">
                <span>${escapeHtml(c.name)}</span>
            </button>
            <button class="tray-remove" aria-label="${label}を比較から外す">×</button>`;
        div.querySelector('.tray-detail').onclick = () => {
            const saved = myCards[key] || {};
            openCardDetailModal({ original: c, key, idx: cardsDB.indexOf(c),
                isOwned: !!saved.owned, level: saved.level || 1, isFav: !!saved.favorite });
        };
        div.querySelector('.tray-remove').onclick = () => removeTrayCard(idx);
        list.appendChild(div);
    });
};
window.clearTray = () => {
    compareTray = [];
    updateTrayUI();
    document.getElementById('trayToggle').focus();
};

// 自画面で開始したドラッグのみ扱う。削除はリスト外の drop で確定し、dragend では確定しない。
let trayDrag = null;
const trayHint = document.getElementById('trayHint');
const defaultTrayHint = trayHint.textContent;
document.addEventListener('dragstart', event => {
    if (currentView !== 'database' || isSelectMode || ownershipDraft || simSelectState.active) return;
    const image = event.target.closest('#dbGrid [data-compare-index]');
    const thumb = event.target.closest('#trayList [data-tray-index]');
    if (!image && !thumb) return;
    const adding = !!image;
    const index = Number(adding ? image.dataset.compareIndex : thumb.dataset.trayIndex);
    trayDrag = { adding, index, wasOpen: trayPanel.classList.contains('open') };
    event.dataTransfer.clearData();
    event.dataTransfer.setData('application/x-traindex-card', String(index));
    event.dataTransfer.effectAllowed = adding ? 'copy' : 'move';
    trayHint.textContent = adding ? 'ここにドロップして追加' : '枠の外にドロップして解除';
    trayPanel.classList.add(adding ? 'adding' : 'removing');
    toggleTray(true);
});

document.addEventListener('dragover', event => {
    if (!trayDrag) return;
    event.preventDefault();
    const valid = trayPanel.contains(event.target) === trayDrag.adding;
    event.dataTransfer.dropEffect = valid ? (trayDrag.adding ? 'copy' : 'move') : 'none';
});

function endTrayDrag() {
    if (!trayDrag) return;
    trayPanel.classList.remove('adding', 'removing');
    trayHint.textContent = defaultTrayHint;
    toggleTray(trayDrag.wasOpen);
    trayDrag = null;
}

document.addEventListener('drop', event => {
    if (!trayDrag) return;
    event.preventDefault();
    const { adding, index } = trayDrag;
    const inside = trayPanel.contains(event.target);
    endTrayDrag();
    if (adding && inside && cardsDB[index]) addToTray(cardsDB[index]);
    if (!adding && !inside) removeTrayCard(index);
});
document.addEventListener('dragend', endTrayDrag);


// Fallback for missing funcs
window.openCardDetailModal = (item) => {
    if (typeof appMode !== 'undefined' && appMode === 'mycards') openMyCardDetailModal(item);
    else openViewDetailModal(item);
};

// --- Filter Modal Logic (Restored) ---

window.renderParamButtons = (targetId, nameAttr) => {
    const container = document.getElementById(targetId);
    if (!container) return;
    container.innerHTML = ''; 

    // パラメータ順序定義（7列3行レイアウト）
    const order = [
        "決定力", "ショートパス", "突破力", "タックル", "セービング", "ジャンプ", "走力",
        "キック力", "ロングパス", "キープ力", "パスカット", "反応速度", "コンタクト", "敏捷性",
        "冷静さ", "キック精度", "ボールタッチ", "マーク", "1対1", "スタミナ"
    ];
    const gkStats = ["セービング", "反応速度", "1対1"];
    // 7列の並びを保ったまま、狭い画面だけ長い名称を短く表示する。
    const compactLabels = {
        "ショートパス":"短パス", "ロングパス":"長パス", "キック精度":"精度",
        "セービング":"セーブ", "パスカット":"Pカット", "反応速度":"反応",
        "コンタクト":"コンタ", "ボールタッチ":"タッチ"
    };

    // 並び替えグリッドの場合のみ、最上行に列一括選択ヘッダーを挿入
    if (targetId === 'sortParamsGrid') {
        const colHeaders = ["SHO", "PAS", "DRB", "DEF①", "DEF②", "PHY", "SPD"];
        colHeaders.forEach((label, colIdx) => {
            const div = document.createElement('div');
            div.className = 'chk-btn';
            div.innerHTML = `
                <label style="background: var(--header-bg); border-color: var(--primary); color: var(--primary); font-weight: bold; padding: 4px 0; font-size: 0.65rem;" onclick="toggleSortColumn(${colIdx}, event)">
                    ${label}
                </label>
            `;
            container.appendChild(div);
        });
    }

    order.forEach(s => {
        const div = document.createElement('div');
        const isGk = gkStats.includes(s);
        div.className = `chk-btn param ${isGk ? 'param-gk' : ''}`;
        const id = `${nameAttr}_${s}`;
        
        const compact = compactLabels[s];
        const label = compact
            ? `<span class="param-label-full">${s}</span><span class="param-label-compact" aria-hidden="true">${compact}</span>`
            : s;
        div.innerHTML = `<input type="checkbox" name="${nameAttr}" value="${s}" id="${id}" aria-label="${s}"><label for="${id}" title="${s}">${label}</label>`;
        container.appendChild(div);
    });

    // レイアウト調整（空セル）
    if (order.length % 7 !== 0) {
        const emptyCount = 7 - (order.length % 7);
        for(let i=0; i<emptyCount; i++) {
            const emptyDiv = document.createElement('div');
            emptyDiv.className = 'chk-btn';
            emptyDiv.style.visibility = 'hidden';
            container.appendChild(emptyDiv);
        }
    }
};

let sortBonusDraft;

function setSortBonusDraft(pos, style, nations = []) {
    sortBonusDraft = { pos, style, nations };
    document.getElementById('sortBonusSummary').textContent =
        [...pos, ...style, ...nations].join('・') || '指定なし（ボーナスなし）';
}

function setFilterChecks(name, vals) {
    document.querySelectorAll(`input[name="${name}"]`).forEach(el => {
        el.checked = vals.includes(el.value);
    });
}

function getFilterChecks(name) {
    return Array.from(document.querySelectorAll(`input[name="${name}"]:checked`), el => el.value);
}

// プレースタイルの選択は別ダイアログで行い、親の絞り込み確定まではチェック状態だけを保持する。
let filterStyleBeforeOpen = [];

function updateFilterStyleSummary() {
    const selected = getFilterChecks('f_sty');
    document.getElementById('filterStyleSummary').textContent = selected.join('・') || '指定なし';
    document.getElementById('btnFilterStyle').textContent = selected.length ? '選択（'+selected.length+'件）' : '選択';
}

window.updateFilterStyleCount = () => {
    document.getElementById('filterStyleCount').textContent = getFilterChecks('f_sty').length+'件選択中';
};

window.openFilterStyleModal = () => {
    filterStyleBeforeOpen = getFilterChecks('f_sty');
    updateFilterStyleCount();
    const dialog = document.getElementById('filterStyleModal');
    dialog.showModal();
    dialog.querySelector('.modal-body').scrollTop = 0;
};

window.closeFilterStyleModal = (apply = false) => {
    if (!apply) setFilterChecks('f_sty',filterStyleBeforeOpen);
    updateFilterStyleSummary();
    document.getElementById('filterStyleModal').close();
    document.getElementById('btnFilterStyle').focus({preventScroll:true});
};

window.openSortBonusModal = () => {
    const options = document.getElementById('sortBonusOptions');
    options.replaceChildren();
    {
        const grids = [
            document.querySelector('#filterBonuses .filter-grid-compact'),
            document.getElementById('filterStyleOptions'),
            document.getElementById('filterNationOptions')
        ];
        grids.forEach(grid => {
            const copy = grid.cloneNode(true);
            copy.removeAttribute('id');
            copy.removeAttribute('onchange');
            const heading = document.createElement('h5');
            heading.className = 'filter-bonus-heading';
            heading.textContent = grid.id === 'filterStyleOptions' ? 'プレースタイル' :
                grid.id === 'filterNationOptions' ? '国籍' : 'ポジション';
            options.appendChild(heading);
            copy.querySelectorAll('input').forEach(el => {
                el.id = 's_' + el.id;
                el.name = el.name.replace('f_', 's_');
                el.nextElementSibling.htmlFor = el.id;
            });
            options.appendChild(copy);
        });
    }
    setFilterChecks('s_pos', sortBonusDraft.pos);
    setFilterChecks('s_sty', sortBonusDraft.style);
    setFilterChecks('s_nation', sortBonusDraft.nations);
    document.getElementById('filterModal').inert = true;
    const modal = document.getElementById('sortBonusModal');
    modal.style.display = 'flex';
    modal.querySelector('.modal-body').scrollTop = 0;
    modal.querySelector('.btn-close').focus({ preventScroll: true });
};

window.checkSortBonuses = (checked) => {
    document.querySelectorAll('#sortBonusOptions input').forEach(el => el.checked = checked);
};

window.closeSortBonusModal = () => {
    document.getElementById('sortBonusModal').style.display = 'none';
    document.getElementById('filterModal').inert = false;
    document.querySelector('#sortBonusSettings .btn-primary').focus({ preventScroll: true });
};

window.applySortBonuses = () => {
    setSortBonusDraft(getFilterChecks('s_pos'), getFilterChecks('s_sty'), getFilterChecks('s_nation'));
    closeSortBonusModal();
};

window.updateSortExplanation = () => {
    const useLevel = document.getElementById('s_use_my_level').checked;
    document.getElementById('sortExplanation').textContent = simSelectState.active
        ? '登録Lvと選手の育成条件を使います。GKは守備3項目、他のポジションはGK専用3項目を集計から除きます。'
        : useLevel ? '所持は登録Lv、未所持は0点で計算します。' : '最大Lv（SSR 50・SR 45）で計算します。';
};

function syncFilterControls() {
    const sim = simSelectState.active;
    const needsPlayer = sim && (!selectedPos || !selectedStyle);
    document.getElementById('f_rar_SSR').checked = dbFilter.rarity.SSR;
    document.getElementById('f_rar_SR').checked = dbFilter.rarity.SR;
    document.getElementById('f_owned_only').checked = sim || (!ownershipDraft && dbFilter.ownedOnly);
    document.getElementById('f_owned_only').disabled = sim || !!ownershipDraft;
    document.getElementById('f_favorite_only').checked = dbFilter.favoriteOnly;
    document.getElementById('f_has_skill').checked = dbFilter.hasSkill;
    document.getElementById('f_has_ability').checked = dbFilter.hasAbility;
    document.getElementById('f_has_special').checked = dbFilter.hasSpecial;

    setFilterChecks('f_release', dbFilter.releaseTypes);
    setFilterChecks('sad_rarity', dbFilter.saRarities);
    setFilterChecks('f_pos', dbFilter.pos);
    setFilterChecks('f_sty', dbFilter.style);
    updateFilterStyleSummary();
    setFilterChecks('f_nation', dbFilter.nations);
    setFilterChecks('f_prm', dbFilter.params);
    setFilterChecks('f_logic', [dbFilter.paramLogic]);
    setFilterChecks('s_basic', [dbFilter.basicSort]);
    document.getElementById('s_split_rarity').checked = dbFilter.splitRarity;
    document.getElementById('s_favorite_first').checked = dbFilter.favoriteFirst;
    setFilterChecks('s_prm', dbFilter.sortParams);
    setSortBonusDraft(dbFilter.sortPos, dbFilter.sortStyle, dbFilter.sortNations);
    saDetailDraft = structuredClone(dbFilter.saDetail);
    updateSaDetailSummary();
    document.getElementById('s_ovr').parentElement.hidden = !sim;
    document.getElementById('s_ovr').disabled = needsPlayer;
    document.getElementById('simSortContext').textContent = sim ? simSortContext() : '';
    document.getElementById('sortParamsGrid').parentElement.inert = needsPlayer;
    document.getElementById('s_use_my_level').checked = sim || dbFilter.useMyLevel;
    document.getElementById('s_use_my_level').disabled = sim;
    document.getElementById('sortBonusSettings').hidden = sim;
    updateSortExplanation();
}

window.openFilterModal = (tabName = 'filter') => {
    renderParamButtons('filterParamsGrid', 'f_prm');
    renderParamButtons('sortParamsGrid', 's_prm');
    renderFilterBonusOptions();
    syncFilterControls();
    document.getElementById('filterModal').style.display = 'flex';
    switchFilterTab(tabName);
};

window.closeFilterModal = () => {
    document.getElementById('filterModal').style.display = 'none';
};

window.switchFilterTab = (tabName) => {
    document.querySelectorAll('#filterModal .filter-tab-content').forEach(el => {
        el.style.display = el.id === 'tab-' + tabName ? 'block' : 'none';
    });
    const btns = document.querySelectorAll('#filterModal .modal-tab-btn');
    btns[0].classList.toggle('active', tabName === 'filter');
    btns[1].classList.toggle('active', tabName === 'sort');
    document.querySelector('#filterModal .modal-body').scrollTop = 0;
};

window.applyFilters = () => {
    dbFilter.rarity.SSR = document.getElementById('f_rar_SSR').checked;
    dbFilter.rarity.SR = document.getElementById('f_rar_SR').checked;
    if (!ownershipDraft) dbFilter.ownedOnly = !simSelectState.active && document.getElementById('f_owned_only').checked;
    dbFilter.favoriteOnly = document.getElementById('f_favorite_only').checked;
    dbFilter.hasSkill = document.getElementById('f_has_skill').checked;
    dbFilter.hasAbility = document.getElementById('f_has_ability').checked;
    dbFilter.hasSpecial = document.getElementById('f_has_special').checked;

    dbFilter.releaseTypes = getFilterChecks('f_release');
    dbFilter.saRarities = getFilterChecks('sad_rarity');
    dbFilter.pos = getFilterChecks('f_pos');
    dbFilter.style = getFilterChecks('f_sty');
    dbFilter.nations = getFilterChecks('f_nation');
    dbFilter.saDetail = structuredClone(saDetailDraft || emptySaDetail());
    dbFilter.params = getFilterChecks('f_prm');
    dbFilter.paramLogic = getFilterChecks('f_logic')[0];
    dbFilter.basicSort = getFilterChecks('s_basic')[0] || 'name';
    dbFilter.splitRarity = document.getElementById('s_split_rarity').checked;
    dbFilter.favoriteFirst = document.getElementById('s_favorite_first').checked;
    dbFilter.sortParams = getFilterChecks('s_prm');
    dbFilter.sortPos = sortBonusDraft.pos;
    dbFilter.sortStyle = sortBonusDraft.style;
    dbFilter.sortNations = sortBonusDraft.nations;
    dbFilter.useMyLevel = !simSelectState.active && document.getElementById('s_use_my_level').checked;

    renderDatabase();
    closeFilterModal();
    window.scrollTo(0, 0);
};

// --- Simulator Condition Logic ---
window.changeCondition = (val, btn) => {
    // UIの切り替え
    document.querySelectorAll('.cond-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    
    // 値の更新
    document.getElementById('conditionMod').value = val;
    
    // 再計算
    if (typeof updateCalc === 'function') updateCalc();
};

// --- 所持管理と一括選択 ---
function inventoryStage(rarity, saved) {
    if (!saved?.owned) return -1;
    const base = rarity === 'SSR' ? 30 : 25;
    return Math.min(4, Math.max(0, Math.ceil(((Number(saved.level) || 1) - base) / 5)));
}

function inventoryAtStage(card, saved, stage) {
    const base = card.rarity === 'SSR' ? 30 : 25;
    const next = {...(saved || {}), owned: stage >= 0};
    if (stage >= 0) next.level = base + stage * 5;
    else if (next.level == null) next.level = base;
    return next;
}

window.startOwnershipMode = () => {
    if (simSelectState.active || isSelectMode || appMode !== 'mycards') return;
    ownershipDraft = new Map();
    document.getElementById('ownershipBar').hidden = false;
    document.getElementById('ownershipCount').textContent = '0枚変更';
    document.getElementById('compareTray').style.display = 'none';
    window.scrollTo(0,0);
    renderDatabase();
};

function updateOwnershipTile(el, item) {
    const saved = ownershipDraft.get(item.key) || myCards[item.key] || {};
    const stage = inventoryStage(item.original.rarity, saved);
    el.classList.toggle('owned', stage >= 0);
    el.classList.toggle('unowned', stage < 0);
    el.classList.toggle('ownership-edited', ownershipDraft.has(item.key));
    el.dataset.stage = String(stage);
    el.querySelector('.ownership-overlay').innerHTML = renderLimitBreak(item.original.rarity, saved.owned, saved.level);
    el.querySelector('.grid-ownership').innerHTML =
        renderLimitBreak(item.original.rarity, saved.owned, saved.level) +
        (saved.owned ? `<span class="card-level">Lv${Number(saved.level)}</span>` : '');
    el.setAttribute('aria-label', item.original.name + ' ' + (stage === -1 ? '未所持' : stage === 4 ? '完凸' : stage + '凸'));
}

function changeOwnershipTile(el, item, event) {
    const saved = ownershipDraft.get(item.key) || myCards[item.key] || {};
    const stage = inventoryStage(item.original.rarity, saved);
    const now = performance.now();
    const last = Number(el.dataset.tapTime || 0);
    const doubleTap = event?.detail === 2 || (event?.detail > 0 && last && now-last < 340);
    el.dataset.tapTime = doubleTap ? '0' : String(now);
    ownershipDraft.set(item.key, inventoryAtStage(item.original, saved, doubleTap ? 4 : stage === 4 ? -1 : stage+1));
    updateOwnershipTile(el, item);
    document.getElementById('ownershipCount').textContent = ownershipDraft.size + '枚変更';
    el.classList.remove('ownership-tap');
    void el.offsetWidth;
    el.classList.add('ownership-tap');
}

window.finishOwnershipMode = (commit) => {
    if (!ownershipDraft) return;
    if (commit) {
        ownershipDraft.forEach((value, key) => { myCards[key] = value; });
        saveInv();
        if (typeof updateCalc === 'function') updateCalc();
    }
    ownershipDraft = null;
    document.getElementById('ownershipBar').hidden = true;
    document.getElementById('compareTray').style.display = 'block';
    renderDatabase();
};
function leaveOwnershipDraft() {
    if (ownershipDraft?.size && !confirm('所持状況の未保存の変更を取り消しますか？')) return false;
    finishOwnershipMode(false);
    return true;
}

window.toggleSelectMode = () => {
    if (ownershipDraft || simSelectState.active) return;
    isSelectMode = !isSelectMode;
    selectedKeys.clear();
    document.getElementById('bulkActionBar').classList.toggle('active', isSelectMode);
    document.getElementById('compareTray').style.display = isSelectMode ? 'none' : 'block';
    if (isSelectMode) window.scrollTo(0, 0);
    updateBulkCount();
    renderDatabase();
};

window.toggleBulkSelect = (key) => {
    if (selectedKeys.has(key)) selectedKeys.delete(key);
    else selectedKeys.add(key);
    const tile = [...document.querySelectorAll('#dbGrid .db-card')].find(el => el.dataset.cardKey === key);
    if (tile) {
        const selected = selectedKeys.has(key);
        tile.classList.toggle('bulk-selected', selected);
        tile.setAttribute('aria-pressed', String(selected));
    }
    updateBulkCount();
};

window.updateBulkCount = () => {
    document.getElementById('bulkCount').textContent = selectedKeys.size;
};

window.advanceSelectedLimitBreak = () => {
    if (!selectedKeys.size) return alert('カードを選択してください。');
    let changes = 0;
    for (const c of cardsDB) {
        const key = c.name + '_' + c.title;
        if (!selectedKeys.has(key)) continue;
        const saved = myCards[key];
        const stage = inventoryStage(c.rarity, saved);
        if (stage < 0 || stage >= 4) continue;
        myCards[key] = inventoryAtStage(c, saved, stage + 1);
        changes++;
    }
    if (!changes) return alert('限界突破できる所持カードがありません。');
    saveInv();
    updateCalc();
    renderDatabase();
};

// 旧入口は、統合したレベル・所持変更へ接続する。
window.execBulkAction = (action, value) => {
    if (action === 'owned') applyBulkLimitBreak(value ? 0 : -1);
    else if (action === 'level_max') applyBulkLimitBreak(4);
};

// カードセット実行
window.setSimSlotFromModal = () => {
    if (!currentModalItem || simSelectState.slotIndex === null) return;
    
    // スロットにセット
    selectedSlots[simSelectState.slotIndex] = currentModalItem.original;
    
    // モーダルを閉じる
    closeCardDetailModal();
    
    // 選択モード終了して戻る
    cancelSimCardSelection(); // フラグ解除とView戻しを兼用
    
    // 再計算
    updateCalc();
};

/* --- 以下、v1.1 一括操作機能の拡張 (新規追加) --- */

// 1. 全選択 / 全解除
window.toggleBulkSelectAll = (doSelect) => {
    // ステップ1で保存したリストを使用
    if (typeof window.lastRenderedItems === 'undefined' || !window.lastRenderedItems) {
        return alert("リストが見つかりません");
    }

    if (doSelect) {
        // 現在表示されている全てのカードのキーを選択セットに追加
        window.lastRenderedItems.forEach(item => {
            selectedKeys.add(item.key);
        });
    } else {
        // 全解除
        selectedKeys.clear();
    }
    
    // 画面更新
    renderDatabase();
    updateBulkCount();
};

// 2. レベル変更モーダルを開く (修正版)
window.openBulkLevelModal = () => {
    // 選択チェック
    if (selectedKeys.size === 0) return alert("カードが選択されていません");
    
    // ★修正: スライダー初期化コードを削除し、単にモーダルを開くだけにする
    document.getElementById('bulkLevelModal').style.display = 'flex';
};

// 3. モーダル内の数値を更新 (ボタン/スライダー用)
window.setBulkLevelVal = (val) => {
    document.getElementById('bulkLevelSlider').value = val;
    document.getElementById('bulkLevelVal').innerText = val;
};

// 4. 一括凸適用実行 (新規追加)
window.applyBulkLimitBreak = (stage) => {
    if (!selectedKeys.size || !Number.isInteger(stage) || stage < -1 || stage > 4) return;
    const state = stage === -1 ? '未所持' : stage === 4 ? '完凸' : stage + '凸';
    if (!confirm(selectedKeys.size + '枚を' + state + 'に設定しますか？')) return;
    for (const card of cardsDB) {
        const key = card.name + '_' + card.title;
        if (selectedKeys.has(key)) myCards[key] = inventoryAtStage(card, myCards[key], stage);
    }
    saveInv();
    updateCalc();
    document.getElementById('bulkLevelModal').style.display = 'none';
    toggleSelectMode();
};

// --- 汎用警告モーダル制御システム ---

// 警告キュー (複数の警告が重なった場合に順番に表示するため)
let warningQueue = [];
let isWarningModalOpen = false;
let currentWarningId = null; // 現在表示中の警告ID

// 警告を表示する関数
// id: LocalStorageに保存するキー (例: 'warn_mobile')
// title: タイトル
// msg: メッセージ本文
// force: trueなら「次回から表示しない」を無視して強制表示 (オプション)
window.showWarning = (id, title, msg, force = false) => {
    // 既に「表示しない」設定済みならスキップ (force=true以外)
    if (!force && localStorage.getItem('tra_hide_' + id)) {
        return;
    }
    
    // キューに追加して処理開始
    warningQueue.push({ id, title, msg });
    processWarningQueue();
};

function processWarningQueue() {
    if (isWarningModalOpen || warningQueue.length === 0) return;

    const warn = warningQueue.shift();
    currentWarningId = warn.id;
    isWarningModalOpen = true;

    const modal = document.getElementById('warningModal');
    const titleEl = document.getElementById('warnModalTitle');
    const msgEl = document.getElementById('warnModalMessage');
    const chk = document.getElementById('chkDontShowAgain');
    const chkLabel = document.querySelector('label[for="chkDontShowAgain"]');

    if (modal && titleEl && msgEl) {
        titleEl.innerHTML = `<i class="fa-solid fa-circle-info"></i> ${warn.title}`;
        msgEl.innerHTML = warn.msg;
        
        // チェックボックスのリセットとUI調整
        if (chk) chk.checked = false;
        
        // FontAwesomeのアイコン切り替えロジック
        if (chk && chkLabel) {
            chk.onchange = function() {
                const icon = this.checked ? '<i class="fa-solid fa-square-check" style="color:var(--primary)"></i>' : '<i class="fa-regular fa-square"></i>';
                chkLabel.innerHTML = `${icon} 次回から表示しない`;
            };
            // 初期状態
            chkLabel.innerHTML = '<i class="fa-regular fa-square"></i> 次回から表示しない';
        }

        modal.style.display = 'flex';
    } else {
        // モーダルがない場合はアラートで代用し、次へ
        alert(`【${warn.title}】\n${warn.msg}`);
        isWarningModalOpen = false;
        processWarningQueue();
    }
}

window.closeWarningModal = () => {
    const modal = document.getElementById('warningModal');
    const chk = document.getElementById('chkDontShowAgain');

    if (chk && chk.checked && currentWarningId) {
        localStorage.setItem('tra_hide_' + currentWarningId, 'true');
    }

    if (modal) modal.style.display = 'none';
    isWarningModalOpen = false;
    currentWarningId = null;

    // 次の警告があれば表示
    setTimeout(processWarningQueue, 300);
};

// OCRボタンのラッパー関数 (HTML側のonclickをこれに置き換える想定)
window.startOcrWithWarning = () => {
    const showOcrFunc = () => { document.getElementById('ocrUpload').click(); };

    // 警告済みかチェック
    if (localStorage.getItem('tra_hide_warn_ocr')) {
        showOcrFunc();
    } else {
        // Warningを表示し、閉じた後にファイル選択を開く必要はないが、
        // ユーザーフロー的には「警告を見てOKなら押す」形にするため、
        // ここでは警告を表示するだけにする。
        // ただし、この実装だと「OKを押した後に自動でファイルが開く」のはブラウザのセキュリティ制限(ユーザーアクション必須)に引っかかる可能性があるため、
        // 「確認しました」を押しただけではファイル選択が開かない。
        // よって、今回は「警告を表示」し、次回以降非表示にする運用とする。
        
        // ※モーダルの構造上、コールバックを持たせるのが複雑になるため、
        // 簡易的に「警告を表示」-> ユーザーが閉じる -> ユーザーがもう一度ボタンを押す、というフロー、
        // または今回だけ `alert` + `confirm` で済ませる手もあるが、
        // 要件通り「チェックしたら表示しなくなる系ダイアログ」を使うため、
        // showWarningを呼び出す。
        
        // ★修正案: ファイル選択ダイアログはJSから非同期で開けないことが多いので、
        // 「警告を見る」ボタンと「ファイル選択」ボタンを分けるか、
        // 初回は警告のみ出して「閉じてからもう一度押してください」とするのが安全。
        
        showWarning(
            'warn_ocr',
            'OCR機能の注意',
            'この機能は画面比率 <b>16:9</b> のスクリーンショットを基準に作成されています。<br>お使いの端末や解像度によっては正しく読み取れない場合があります。<br>画像の読み取り制度は8～9割です。誤って読み取った箇所は手動での修正をお願いします。<br>あらかじめご了承ください。'
        );
        
        // 警告が表示された場合でも、裏でclickイベントを発火させるのはリスクがあるため、
        // ここでは「警告が出た場合は処理を中断（次回から出ない）」とするか、
        // 警告ダイアログの「確認」ボタンにコールバックを仕込む必要がある。
        // 今回の `processWarningQueue` はシンプル設計なので、
        // 以下のロジックを追加して対応する。
    }
};

// キュー処理にコールバック機能を追加拡張（既存関数をオーバーライド）
// 上記の processWarningQueue を少し修正して、閉じたときのアクションを追加できるようにします。
// ですが、今回は「警告を表示する」ことが主目的なので、
// OCRボタンを押したとき -> 未確認なら警告表示(ファイル選択は開かない) -> 確認済みならファイル選択開く
// という挙動にします。
window.handleOcrClick = () => {
    if (!localStorage.getItem('tra_hide_warn_ocr')) {
        showWarning(
            'warn_ocr',
            'OCR機能の注意',
            'この機能は画面比率 <b>16:9</b> のスクリーンショットを基準に作成されています。<br>お使いの端末や解像度によっては正しく読み取れない場合があります。<br>あらかじめご了承ください。<br><br><span style="color:#fbbf24; font-size:0.8rem;">※確認後、もう一度ボタンを押してください。</span>'
        );
    } else {
        document.getElementById('ocrUpload').click();
    }
};

// ==========================================
// --- v1.9 新機能ロジック ---
// ==========================================

// --- 新規追加カードのアナウンス機能 ---
let newCardsToAnnounce = [];

function checkNewCards() {
    let viewedCardsStr = localStorage.getItem('tra_viewed_cards');
    newCardsToAnnounce = [];

    if (!viewedCardsStr) {
        // 初回アクセス: 基準数(INITIAL_CARD_COUNT)を超える分を新カードとする
        if (cardsDB.length > INITIAL_CARD_COUNT) {
            newCardsToAnnounce = cardsDB.slice(INITIAL_CARD_COUNT);
        }
        // 今のINITIAL_CARD_COUNTまでのカードを「確認済み」として保存
        let initialViewed = cardsDB.slice(0, INITIAL_CARD_COUNT).map(c => c.name + "_" + c.title);
        localStorage.setItem('tra_viewed_cards', JSON.stringify(initialViewed));
    } else {
        // 2回目以降
        let viewedArray = JSON.parse(viewedCardsStr);
        cardsDB.forEach(c => {
            const key = c.name + "_" + c.title;
            if (!viewedArray.includes(key)) {
                newCardsToAnnounce.push(c);
            }
        });
    }

    if (newCardsToAnnounce.length > 0) {
        renderNewCardAnnounceModal();
    }
}

function renderNewCardAnnounceModal() {
    const body = document.getElementById('newCardAnnounceBody');
    body.innerHTML = '';
    
    newCardsToAnnounce.forEach(c => {
        const imgPath = `img/cards/${c.name}_${c.title}.png`;
        const el = document.createElement('div');
        el.className = 'db-card';
        el.style.border = '1px solid #444';
        el.innerHTML = `
            <img src="${imgPath}" class="db-card-img" loading="lazy" onerror="this.src='https://placehold.jp/100x133.png?text=NoImg'">
            <div class="db-info">
                <div class="db-name">${c.name}</div>
                <div class="db-badges">
                    <span class="badge ${c.rarity}">${c.rarity}</span>
                </div>
            </div>
        `;
        body.appendChild(el);
    });

    document.getElementById('newCardAnnounceModal').style.display = 'flex';
}

window.closeNewCardAnnounceModal = () => {
    let viewedCards = JSON.parse(localStorage.getItem('tra_viewed_cards') || '[]');
    newCardsToAnnounce.forEach(c => {
        const key = c.name + "_" + c.title;
        if (!viewedCards.includes(key)) {
            viewedCards.push(key);
        }
    });
    localStorage.setItem('tra_viewed_cards', JSON.stringify(viewedCards));
    document.getElementById('newCardAnnounceModal').style.display = 'none';
};

// --- 代用カード検索機能 ---

window.openSubstituteModal = () => {
    if (!currentModalItem) return;
    substituteSearch.targetCard = currentModalItem;
    document.getElementById('substituteSearchModal').style.display = 'flex';
    toggleSubstBonusOption();
};

window.closeSubstituteSearchModal = () => {
    document.getElementById('substituteSearchModal').style.display = 'none';
};

window.toggleSubstBonusOption = () => {
    const criteriaEl = document.querySelector('input[name="subst_criteria"]:checked');
    if(!criteriaEl) return;
    const criteria = criteriaEl.value;
    const bonusWrap = document.getElementById('subst_bonus_wrap');
    if (bonusWrap) {
        bonusWrap.style.display = (criteria === 'params') ? 'block' : 'none';
    }
};

window.execSubstituteSearch = () => {
    substituteSearch.criteria = document.querySelector('input[name="subst_criteria"]:checked').value;
    substituteSearch.ownedOnly = document.getElementById('subst_owned_only').checked;
    substituteSearch.useBonus = document.getElementById('subst_use_bonus').checked;
    substituteSearch.active = true;

    closeSubstituteSearchModal();
    closeCardDetailModal(); // 詳細画面を閉じる

    // 通常のフィルタをリセットして競合を防ぐ
    resetFilters();
    dbFilter.splitRarity = false; // 代用検索は一致率順を優先
    substituteSearch.active = true;
    
    // スクロールを上部に戻す
    window.scrollTo(0,0);

    renderDatabase();
};

window.clearSubstituteSearch = () => {
    substituteSearch.active = false;
    substituteSearch.targetCard = null;
    renderDatabase();
};

// スコア計算ロジック (0〜100を返す)
function calculateSubstituteScore(baseCardObj, targetCardObj, criteria, useBonus) {
    const baseC = baseCardObj.original;
    const targetC = targetCardObj.original;

    if (criteria === 'params') {
        // パラメータ比較 (コサイン類似度 + 差の割合)
        const baseLevel = baseCardObj.level || (baseC.rarity === 'SSR' ? 50 : 45);
        const targetLevel = targetCardObj.level || (targetC.rarity === 'SSR' ? 50 : 45);

        let basePos = null, baseStyle = null;
        let targetPos = null, targetStyle = null;

        if (useBonus) {
            // 元カードのボーナスとポジションを特定
            baseStyle = baseC.bonuses && baseC.bonuses.length > 0 ? baseC.bonuses[0].type : baseC.bonus_type;
            basePos = Object.keys(POS_MAP).find(p => POS_MAP[p].includes(baseStyle)) || null;

            // ターゲットカードも、元カードと同じ環境(basePos, baseStyle)で起用されたと仮定して計算する。
            // これにより、元カードと同じ種類のボーナスのみが計算に含まれる。
            targetPos = basePos;
            targetStyle = baseStyle;
        }

        const baseStats = getCardStatsAtLevel(baseC, baseLevel, basePos, baseStyle, 1.0);
        const targetStats = getCardStatsAtLevel(targetC, targetLevel, targetPos, targetStyle, 1.0);

        const allStats = [...STATS, ...GK_STATS];
        
        let dotProduct = 0, normBase = 0, normTarget = 0;
        let sumBase = 0, sumTarget = 0;

        allStats.forEach(s => {
            const baseVal = (baseStats[s] || 0);
            const targetVal = (targetStats[s] || 0);

            // 【修正】対象カードの数値が元カードを上回る場合、あふれた分を切り捨て（元カードの数値にキャップ）
            // これにより、上位互換カードがペナルティを受けず、一致率100%に近づく
            const cappedTargetVal = Math.min(targetVal, baseVal);

            // 0除算防止およびペナルティ緩和のための基礎値+10
            const vB = baseVal + 10;
            const vT = cappedTargetVal + 10;

            dotProduct += vB * vT;
            normBase += vB * vB;
            normTarget += vT * vT;

            sumBase += vB;
            sumTarget += vT;
        });
        if (normBase === 0 || normTarget === 0) return 0;

        const cosineSim = dotProduct / (Math.sqrt(normBase) * Math.sqrt(normTarget));
        
        let magnitudeSim = 0;
        if (sumBase > 0) {
            const diffRatio = Math.abs(sumBase - sumTarget) / sumBase;
            magnitudeSim = Math.max(0, 1 - diffRatio);
        }

        // 類似度70%, スケール30%
        return (cosineSim * 0.7 + magnitudeSim * 0.3) * 100;

    } else if (criteria === 'skills') {
        // スキル名比較
        const getSaNames = (c) => (c.abilities || []).map(a => typeof a === 'object' ? a.name : a);
        const baseSa = getSaNames(baseC);
        const targetSa = getSaNames(targetC);

        if (baseSa.length === 0) return 0;

        let matchCount = 0;
        baseSa.forEach(bName => {
            if (targetSa.includes(bName)) matchCount++;
        });

        return (matchCount / baseSa.length) * 100;

    } else if (criteria === 'special') {
        // 特殊効果比較
        const getSeTypeVal = (c) => {
            let res = {};
            (c.special_effects || []).forEach(se => res[se.type] = se.value);
            return res;
        };

        const baseSe = getSeTypeVal(baseC);
        const targetSe = getSeTypeVal(targetC);
        const baseKeys = Object.keys(baseSe);

        if (baseKeys.length === 0) return 0;

        let totalScore = 0;
        baseKeys.forEach(k => {
            if (targetSe[k]) {
                const ratio = Math.min(1, targetSe[k] / baseSe[k]);
                totalScore += ratio;
            }
        });

        return (totalScore / baseKeys.length) * 100;
    }
    return 0;
}

// --- お知らせ履歴・起動時の未確認通知 ---
let displayedAnnouncementId = null;
let announcementOpenedForStartup = false;
let startupAnnouncementQueue = [];
let startupAnnouncementsDeferred = false;
let announcementReadIdsInMemory = null;

function validAnnouncement(info) {
    return info && info.id != null && typeof info.title === 'string' && typeof info.message === 'string';
}

function legacyAnnouncementRead(id) {
    const read = localStorage.getItem('tra_read_info_id');
    if (read === null) return false;
    if (read === String(id)) return true;
    return Number.isFinite(Number(read)) && Number.isFinite(Number(id)) && Number(read) >= Number(id);
}

function storedAnnouncementReadIds() {
    try {
        const ids = JSON.parse(localStorage.getItem('tra_read_info_ids')||'null');
        return Array.isArray(ids) ? new Set([...ids.map(String),...(announcementReadIdsInMemory||[])]) : announcementReadIdsInMemory;
    } catch { return announcementReadIdsInMemory; }
}

function isAnnouncementRead(id) {
    const ids = storedAnnouncementReadIds();
    return ids ? ids.has(String(id)) : legacyAnnouncementRead(id);
}

function markAnnouncementRead(id) {
    // v4の既読判定を最初の確認時に個別IDへ引き継ぐ。
    const ids = storedAnnouncementReadIds() || new Set(
        announcementRows(infoDB).filter(row=>legacyAnnouncementRead(row.id)).map(row=>String(row.id))
    );
    ids.add(String(id));
    announcementReadIdsInMemory = ids;
    try {
        localStorage.setItem('tra_read_info_ids',JSON.stringify([...ids]));
        if (!legacyAnnouncementRead(id)) localStorage.setItem('tra_read_info_id',String(id));
    } catch (error) { console.warn('お知らせの確認状態を保存できませんでした',error); }
}

window.showCurrentAnnouncement = () => {
    switchView('announcements');
    if (currentView === 'announcements') window.scrollTo(0,0);
};

function renderPublicAnnouncementList() {
    const list = document.getElementById('publicAnnouncementList');
    const status = document.getElementById('publicAnnouncementStatus');
    const refresh = document.getElementById('btnRefreshPublicAnnouncements');
    if (!list || !status || !refresh) return;
    const rows = announcementRows(infoDB);
    refresh.disabled = announcementLoadState === 'loading';
    status.textContent = {
        loading: 'お知らせを取得中…',
        cached: '保存済みの履歴を表示しています。最新情報は取得できませんでした。',
        unavailable: 'お知らせを取得できませんでした。更新してください。'
    }[announcementLoadState] || '';
    list.replaceChildren();
    if (!rows.length && announcementLoadState === 'ready') {
        const empty = document.createElement('p');
        empty.className = 'filter-note';
        empty.textContent = '配信されたお知らせはありません。';
        list.append(empty);
    }
    for (const row of rows) {
        const unread = !isAnnouncementRead(row.id);
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'public-announcement-item'+(unread ? ' is-unread' : '');
        item.dataset.announcementId = String(row.id);
        const title = document.createElement('strong');
        title.className = 'announcement-title';
        title.textContent = row.title;
        const date = document.createElement('span');
        date.className = 'announcement-date';
        date.textContent = row.date;
        item.append(title,date);
        if (unread) {
            const badge = document.createElement('span');
            badge.className = 'announcement-unread';
            badge.textContent = '未確認';
            item.append(badge);
        }
        const chevron = document.createElement('i');
        chevron.className = 'fa-solid fa-chevron-right announcement-chevron';
        chevron.setAttribute('aria-hidden','true');
        item.append(chevron);
        item.onclick = ()=>openAnnouncementDetail(row.id);
        list.append(item);
    }
}

function openAnnouncementDetail(id,startup=false) {
    const info = announcementRows(infoDB).find(row=>String(row.id)===String(id));
    if (!info) return;
    displayedAnnouncementId = String(info.id);
    announcementOpenedForStartup = startup;
    document.getElementById('infoAnnounceTitle').textContent = info.title;
    document.getElementById('infoAnnounceDate').textContent = info.date;
    document.getElementById('infoAnnounceMessage').textContent = info.message;
    document.getElementById('btnDeferAnnouncement').textContent = startup ? '後で読む' : '戻る';
    document.getElementById('btnConfirmAnnouncement').textContent = isAnnouncementRead(info.id) ? '閉じる' : '確認しました';
    const modal = document.getElementById('infoAnnounceModal');
    modal.style.display = 'flex';
    modal.querySelector('.modal-body').scrollTop = 0;
    document.getElementById('btnConfirmAnnouncement').focus({preventScroll:true});
}

function showNextStartupAnnouncement() {
    while (startupAnnouncementQueue.length) {
        const id = startupAnnouncementQueue.shift();
        if (!isAnnouncementRead(id) && announcementRows(infoDB).some(row=>String(row.id)===id)) {
            openAnnouncementDetail(id,true);
            return;
        }
    }
}

function showUnreadAnnouncement() {
    if (startupAnnouncementsDeferred) return;
    const unread = announcementRows(infoDB).filter(row=>!isAnnouncementRead(row.id)).map(row=>String(row.id));
    if (document.getElementById('infoAnnounceModal').style.display === 'flex') {
        if (announcementOpenedForStartup) startupAnnouncementQueue = unread.filter(id=>id!==displayedAnnouncementId);
        return;
    }
    startupAnnouncementQueue = unread;
    showNextStartupAnnouncement();
}

window.closeInfoAnnounceModal = (confirmed=true) => {
    const id = displayedAnnouncementId;
    const startup = announcementOpenedForStartup;
    if (id !== null && confirmed) markAnnouncementRead(id);
    displayedAnnouncementId = null;
    announcementOpenedForStartup = false;
    document.getElementById('infoAnnounceModal').style.display = 'none';
    renderPublicAnnouncementList();
    if (startup && confirmed) {
        showNextStartupAnnouncement();
    } else {
        if (startup) startupAnnouncementsDeferred = true;
        startupAnnouncementQueue = [];
        if (currentView === 'announcements') {
            const item = [...document.querySelectorAll('#publicAnnouncementList button')].find(button=>button.dataset.announcementId===id);
            item?.focus({preventScroll:true});
        }
    }
};

// --- ボーナス・スキル詳細の共通絞り込み ---
function renderFilterBonusOptions() {
    const positionGrid = document.querySelector('#filterBonuses .filter-grid-compact');
    FILTER_POSITION_ORDER.forEach(pos => {
        const input = [...positionGrid.querySelectorAll('input')].find(el => el.value === pos);
        if (input) positionGrid.appendChild(input.parentElement);
    });
    const chips = (parentId, name, values, withIcon) => {
        const parent = document.getElementById(parentId);
        parent.replaceChildren();
        for (const [index, value] of values.entries()) {
            const div = document.createElement('div');
            div.className = 'chk-btn';
            const id = name + '_' + index;
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.name = name;
            input.value = value;
            input.id = id;
            const label = document.createElement('label');
            label.htmlFor = id;
            if (withIcon) {
                const icon = document.createElement('img');
                icon.src = 'img/styles/' + STYLE_ICONS[value] + '.png';
                icon.alt = '';
                label.append(icon);
            }
            const nameLabel = document.createElement('span');
            nameLabel.textContent = value;
            label.append(nameLabel);
            div.append(input,label);
            parent.append(div);
        }
    };
    chips('filterStyleOptions','f_sty',orderedPlayStyles(),true);
    chips('filterNationOptions','f_nation',getPresentBonusNations(),false);
    if (!getPresentBonusNations().length) document.getElementById('filterNationOptions').textContent = '登録された国籍ボーナスなし';
}

function emptySaDetail() {
    return {active:false, type:'skill', skillTypes:[], induced:[], conditions:[], targetStats:[]};
}

function refreshSaDetailActive(detail) {
    detail.active = true;
}

function checkCardMatchesSaDetail(card, detail, rarities = []) {
    if (!detail?.active) return true;
    return (card.abilities || []).some(ref => {
        const resolved = resolveCardSA(card, ref);
        if (rarities.length && !rarities.includes(resolved.rarity)) return false;
        const skill = skillsDB.find(s => s.name === resolved.name && s.rarity === resolved.rarity)
            || (resolved.isSkill && skillsDB.find(s => s.name === resolved.name));
        const ability = abilitiesDB.find(a => a.name === resolved.name && a.rarity === resolved.rarity)
            || (resolved.isAbility && abilitiesDB.find(a => a.name === resolved.name));
        if ((!skill && !ability) || detail.type === 'skill' && !skill || detail.type === 'ability' && !ability) return false;
        if (detail.skillTypes.length && (!skill || !skillCategories(skill).some(type=>detail.skillTypes.includes(type)))) return false;
        if (detail.induced?.length && (!skill || !normalizeSkillValues(skill.additional_effect).some(type=>detail.induced.includes(type)))) return false;
        if (detail.conditions.length && (!ability || !detail.conditions.includes(ability.condition))) return false;
        if (detail.targetStats.length) {
            const stats = detail.type === 'ability' ? (ability?.targets || []) : [
                ...(skill?.params || []).map(p => p.stat),
                ...(skill?.ally_params || []).map(p => p.stat),
                ...(detail.type === 'all' ? ability?.targets || [] : [])
            ];
            if (!detail.targetStats.some(st => stats.includes(st))) return false;
        }
        return true;
    });
}

let saDetailType = 'skill';

function updateSaDetailSummary() {
    const detail = saDetailDraft || emptySaDetail();
    const label = detail.type === 'skill' ? 'スキルのみ' : detail.type === 'ability' ? 'アビリティのみ' : '';
    const summary = document.getElementById('saDetailSummary');
    summary.hidden = !detail.active;
    summary.textContent = [label,...detail.skillTypes,...detail.induced.map(type=>'誘発 '+type),...detail.conditions,...detail.targetStats].filter(Boolean).join('・');
}

window.openSaDetailFilterModal = () => {
    const detail = saDetailDraft || dbFilter.saDetail;
    const build = (container, name, values) => {
        const parent = document.getElementById(container);
        parent.replaceChildren();
        values.forEach((value, index) => {
            const div = document.createElement('div');
            div.className = 'chk-btn';
            div.innerHTML = `<input type="checkbox" id="${name}_${index}" name="${name}" value="${escapeHtml(value)}"><label for="${name}_${index}">${escapeHtml(value)}</label>`;
            parent.appendChild(div);
        });
    };
    build('sadSkillTypeContainer','sad_stype',ALL_SKILL_TYPES);
    build('sadInducedContainer','sad_induced',ALL_SKILL_TYPES);
    build('sadConditionContainer','sad_cond',[...new Set(abilitiesDB.map(a=>a.condition).filter(Boolean))]);
    renderParamButtons('sadTargetParamContainer','sad_param');
    setFilterChecks('sad_stype',detail.skillTypes);
    setFilterChecks('sad_induced',detail.induced || []);
    setFilterChecks('sad_cond',detail.conditions);
    setFilterChecks('sad_param',detail.targetStats);
    setSaDetailType(detail.type);
    document.getElementById('filterModal').inert = true;
    document.getElementById('saDetailFilterModal').style.display = 'flex';
};

window.setSaDetailType = type => {
    saDetailType = type;
    const ids = {skill:'btnSaTypeSkill',ability:'btnSaTypeAbility'};
    Object.entries(ids).forEach(([key,id]) => {
        document.getElementById(id).classList.toggle('active', key === type);
        document.getElementById(id).setAttribute('aria-pressed', String(key === type));
    });
    document.getElementById('sadSkillTypeGroup').style.display = type === 'skill' ? 'block' : 'none';
    document.getElementById('sadInducedGroup').style.display = type === 'skill' ? 'block' : 'none';
    document.getElementById('sadConditionGroup').style.display = type === 'ability' ? 'block' : 'none';
};

window.closeSaDetailFilterModal = () => {
    document.getElementById('saDetailFilterModal').style.display = 'none';
    document.getElementById('filterModal').inert = false;
};
window.applySaDetailFilter = () => {
    saDetailDraft = {
        type:saDetailType,
        induced: saDetailType === 'skill' ? getFilterChecks('sad_induced') : [],
        skillTypes: saDetailType === 'skill' ? getFilterChecks('sad_stype') : [],
        conditions: saDetailType === 'ability' ? getFilterChecks('sad_cond') : [],
        targetStats: getFilterChecks('sad_param')
    };
    refreshSaDetailActive(saDetailDraft);
    updateSaDetailSummary();
    closeSaDetailFilterModal();
};
window.resetSaDetailFilter = () => {
    saDetailDraft = emptySaDetail();
    updateSaDetailSummary();
    closeSaDetailFilterModal();
};


// 比較リストへのタッチ追加。図鑑・Mycards の画像を長押ししてから移動する。
;(() => {
    const grid = document.getElementById('dbGrid');
    if (!grid || grid.dataset.touchCompare) return;
    grid.dataset.touchCompare = 'on';

    const holdMs = 380;
    const moveThreshold = 9;
    let gesture = null;

    function canAdd() {
        return currentView === 'database' && !isSelectMode && !ownershipDraft &&
            !simSelectState.active && !trayDrag && gesture.image.isConnected &&
            cardsDB[gesture.index] === gesture.card;
    }

    function overTray(touch) {
        const target = document.elementFromPoint(touch.clientX, touch.clientY);
        return target && trayPanel.contains(target);
    }

    function movePreview(touch) {
        const { clientX: x, clientY: y } = touch;
        const left = Math.max(0, Math.min(window.innerWidth - 57, x - 28));
        const top = y > 96 ? y - 91 : y + 15;
        gesture.preview.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        trayHint.textContent = gesture.moved && overTray(touch)
            ? '指を離して追加' : 'ここにドラッグして追加';
    }

    function cancel() {
        if (!gesture) return;
        const { image, timer, preview, wasOpen } = gesture;
        gesture = null;
        clearTimeout(timer);
        image.draggable = true;
        if (preview) {
            preview.remove();
            trayHint.textContent = defaultTrayHint;
            trayPanel.classList.remove('adding');
            toggleTray(wasOpen);
        }
    }

    function startDrag() {
        if (!canAdd()) return cancel();
        const preview = new Image();
        preview.src = gesture.image.currentSrc || gesture.image.src;
        preview.alt = '';
        preview.style.cssText = [
            'position:fixed', 'top:0', 'left:0', 'width:55px', 'height:73px',
            'object-fit:cover', 'border:2px solid var(--primary)', 'border-radius:5px',
            'box-shadow:0 4px 12px #0009', 'pointer-events:none', 'z-index:950'
        ].join(';');
        gesture.preview = preview;
        gesture.wasOpen = trayPanel.classList.contains('open');
        document.body.appendChild(preview);
        trayPanel.classList.add('adding');
        toggleTray(true);
        movePreview(gesture.start);
    }

    // 画像の標準ドラッグは指を触れている間だけ休止する。
    grid.addEventListener('touchstart', event => {
        const image = event.target.closest('img[data-compare-index]');
        if (!image || event.touches.length !== 1 || gesture || trayDrag) return;
        const index = Number(image.dataset.compareIndex);
        if (!cardsDB[index]) return;
        image.draggable = false;
        gesture = {
            image, index, card: cardsDB[index], start: event.touches[0],
            timer: setTimeout(startDrag, holdMs), preview: null, moved: false
        };
    }, {passive: true});

    grid.addEventListener('touchmove', event => {
        if (!gesture) return;
        if (event.touches.length !== 1 || !event.cancelable || !canAdd()) return cancel();
        const touch = event.touches[0];
        const start = gesture.start;
        const distance = Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY);
        if (!gesture.preview) {
            if (distance > moveThreshold) cancel();
            return;
        }
        event.preventDefault();
        if (distance > moveThreshold) gesture.moved = true;
        movePreview(touch);
    }, {passive: false});

    grid.addEventListener('touchend', event => {
        if (!gesture) return;
        if (!gesture.preview) return cancel();
        if (event.cancelable) event.preventDefault();
        const { card, moved } = gesture;
        const drop = moved && canAdd() && overTray(event.changedTouches[0]);
        cancel();
        if (drop) addToTray(card);
    }, {passive: false});

    grid.addEventListener('contextmenu', event => {
        if (gesture && event.target === gesture.image) event.preventDefault();
    });
    document.addEventListener('touchstart', event => {
        if (event.touches.length > 1) cancel();
    }, {capture: true, passive: true});
    grid.addEventListener('touchcancel', cancel, {passive: true});
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
})();

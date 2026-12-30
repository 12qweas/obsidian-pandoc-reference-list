import {
    Events,
    MarkdownView,
    Menu,
    Plugin,
    WorkspaceLeaf,
    debounce,
    setIcon,
    Notice,
} from 'obsidian';
import which from 'which';
import { EditorView } from '@codemirror/view';
import path from 'path';

// 内部模块导入
import {
    citeKeyCacheField,
    citeKeyPlugin,
    bibManagerField,
    editorTooltipHandler,
} from './editorExtension';
import { t } from './lang/helpers';
import { processCiteKeys } from './markdownPostprocessor';
import {
    DEFAULT_SETTINGS,
    ReferenceListSettings,
    ReferenceListSettingsTab,
} from './settings';
import { TooltipManager } from './tooltip';
import { ReferenceListView, viewType } from './view';
import { PromiseCapability, fixPath, getVaultRoot } from './helpers';
import { BibManager, getScopedSettings } from './bib/bibManager';
import { CiteSuggest } from './citeSuggest/citeSuggest';
import { isZoteroRunning } from './bib/helpers';

// 图表交叉引用系统（按职责拆分到 ./figures）
import {
    figureSettingsField,
    figureScanField,
    figureDecorationField,
    getEditorScan,
    refreshFigureLabels,
} from './figures/figureExtension';
import { FigureRenderer } from './figures/figurePostprocessor';
import { nextFigureId } from './figures/scanner';
import { FigureTableSuggest } from './figures/figureSuggest';
import {
    FigureNavigatorView,
    VIEW_TYPE_FIGURE_NAV,
} from './figures/figureNavView';

type RefreshScope = 'source' | 'style' | 'citations';

export default class ReferenceList extends Plugin {
    settings: ReferenceListSettings;
    emitter: Events;
    tooltipManager: TooltipManager;
    cacheDir: string;
    bibManager: BibManager;
    _initPromise: PromiseCapability<void>;
    statusBarIcon: HTMLElement;
    readonly figureRenderer = new FigureRenderer(this);
    private pendingRefresh: RefreshScope;
    private referenceRequest = 0;
    private unloaded = false;

    get initPromise() { if (!this._initPromise) return (this._initPromise = new PromiseCapability()); return this._initPromise; }

    async onload() {
        const { app } = this;

        // 1. 加载设置与样式（侧边栏/Widget 样式由 styles.css 统一提供）
        await this.loadSettings();
        if (this.unloaded) return;
        this.applyCssStyles();

        // 2. 注册视图
        this.registerView(viewType, (leaf: WorkspaceLeaf) => new ReferenceListView(leaf, this));
        this.registerView(VIEW_TYPE_FIGURE_NAV, (leaf: WorkspaceLeaf) => new FigureNavigatorView(leaf, this));

        // 3. 初始化管理器
        this.cacheDir = path.join(getVaultRoot(), '.pandoc');
        this.emitter = new Events();
        this.bibManager = new BibManager(this);

        this.initPromise.promise
            .then(() => this.bibManager.reinit(true, true))
            .catch((error) => {
                console.error('Error initializing bibliography', error);
                if (!this.unloaded) new Notice(t('Unable to refresh bibliography'));
            });

        // 4. 注册界面组件
        this.addSettingTab(new ReferenceListSettingsTab(this));
        this.registerEditorSuggest(new CiteSuggest(app, this));
        this.registerEditorSuggest(new FigureTableSuggest(this));
        this.tooltipManager = new TooltipManager(this);
        this.registerMarkdownPostProcessor(this.figureRenderer.process);
        this.registerMarkdownPostProcessor(processCiteKeys(this));

        // 5. 注册编辑器扩展
        this.registerEditorExtension([
            bibManagerField.init(() => this.bibManager),
            citeKeyCacheField,
            citeKeyPlugin,
            editorTooltipHandler(this.tooltipManager),
            // 图表系统：注入设置 -> 缓存扫描 -> 生成装饰（顺序即字段计算顺序）
            figureSettingsField.init(() => this.settings),
            figureScanField,
            figureDecorationField,
        ]);

        // 6. 系统路径修正与初始化
        fixPath().then(async () => {
            if (!this.unloaded && !this.settings.pathToPandoc) {
                const pandoc = await which('pandoc').catch(() => '');
                if (pandoc && !this.unloaded) {
                    this.settings.pathToPandoc = pandoc;
                    await this.saveSettings();
                }
            }
        }).catch((error) => console.error('Error resolving Pandoc path', error)).finally(() => {
            this.initPromise.resolve();
            if (!this.unloaded) this.app.workspace.trigger('parse-style-settings');
        });

        // 7. 注册命令
        this.addCommand({ id: 'focus-reference-list-view', name: t('Show reference list'), callback: async () => this.initLeaf() });
        this.addCommand({ id: 'open-figure-navigator', name: t('Open figure navigator'), callback: () => this.initFigureLeaf() });
        this.addCommand({
            id: 'insert-fig-timestamp',
            name: t('Insert figure ID (timestamp)'),
            editorCallback: (editor) => editor.replaceSelection(`{#fig:${nextFigureId(getEditorScan(editor))}}`),
        });

        // 8. 全局事件监听
        document.body.toggleClass('pwc-tooltips', !!this.settings.showCitekeyTooltips);

        const refresh = debounce(() => this.processReferences(), 100, true);
        this.register(() => refresh.cancel());
        this.registerEvent(app.metadataCache.on('changed', (file) => {
            if (file === app.workspace.getActiveFile()) refresh();
        }));
        this.registerEvent(app.workspace.on('file-open', () => {
            // A tab can open another note without changing the active leaf.
            this.tooltipManager.hideTooltip();
            this.referenceRequest++;
            refresh();
        }));
        this.registerEvent(app.workspace.on('active-leaf-change', (leaf) => {
            if (leaf?.view instanceof MarkdownView) {
                this.tooltipManager.hideTooltip();
                this.referenceRequest++;
                refresh();
                return;
            }
            // Focusing the sidebar should keep the last note's bibliography.
            let inRoot = !leaf;
            app.workspace.iterateRootLeaves((rootLeaf) => {
                if (rootLeaf === leaf) inRoot = true;
            });
            if (inRoot) {
                this.referenceRequest++;
                refresh.cancel();
                this.view?.setNoContentMessage();
            }
        }));

        // 9. 状态栏初始化
        (async () => {
            this.initStatusBar();
            this.setStatusBarLoading();
            await this.initPromise.promise;
            await this.bibManager.initPromise.promise;
            if (this.unloaded) return;
            this.setStatusBarIdle();
            this.processReferences();
        })();
    }

    onunload() {
        this.unloaded = true;
        this.referenceRequest++;
        this.initPromise.resolve();
        this.emitSettingsUpdate.cancel();
        document.body.removeClass('pwc-tooltips');
        this.app.workspace.getLeavesOfType(viewType).forEach((leaf) => leaf.detach());
        this.app.workspace.getLeavesOfType(VIEW_TYPE_FIGURE_NAV).forEach((leaf) => leaf.detach());
        this.bibManager?.destroy();
    }

    initStatusBar() {
        const ico = (this.statusBarIcon = this.addStatusBarItem());
        ico.addClass('pwc-status-icon', 'clickable-icon');
        ico.setAttr('aria-label', t('Pandoc reference list settings'));
        this.setStatusBarIdle();

        ico.addEventListener('click', (e) => {
            const menu = new Menu();
            menu.addItem((item) => item.setTitle(t('Pandoc reference list settings')).setIcon('settings').onClick(() => {
                // @ts-expect-error - app.setting 为 Obsidian 未公开的内部 API
                this.app.setting.open();
                // @ts-expect-error - app.setting 为 Obsidian 未公开的内部 API
                this.app.setting.openTabById(this.manifest.id);
            }));
            menu.addItem((item) => item.setTitle(t('Refresh bibliography')).setIcon('refresh-cw').onClick(async () => {
                this.emitSettingsUpdate.cancel();
                this.pendingRefresh = undefined;
                this.setStatusBarLoading();
                try {
                    await this.bibManager.reinit(true);
                    await this.processReferences();
                    new Notice(t('Bibliography refreshed'));
                } catch (error) {
                    console.error(error);
                    new Notice(t('Unable to refresh bibliography'));
                } finally {
                    this.setStatusBarIdle();
                }
            }));
            menu.addItem((item) => item.setTitle(t('Open figure navigator')).setIcon('image').onClick(() => this.initFigureLeaf()));
            menu.showAtPosition({ x: e.clientX, y: e.clientY });
        });

        ico.addEventListener('contextmenu', (e) => { e.preventDefault(); this.initLeaf(); });
    }

    setStatusBarLoading() { this.statusBarIcon.addClass('is-loading'); setIcon(this.statusBarIcon, 'lucide-loader'); }
    setStatusBarIdle() { this.statusBarIcon.removeClass('is-loading'); setIcon(this.statusBarIcon, 'lucide-at-sign'); }

    get view() {
        const view = this.app.workspace.getLeavesOfType(viewType)[0]?.view;
        return view instanceof ReferenceListView ? view : undefined;
    }

    async initLeaf() {
        if (this.view) return this.revealLeaf(viewType);
        await this.app.workspace.getRightLeaf(false).setViewState({ type: viewType });
        this.revealLeaf(viewType);
        this.processReferences();
    }

    async initFigureLeaf() {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_FIGURE_NAV);
        if (leaves.length > 0) { this.app.workspace.revealLeaf(leaves[0]); return; }
        await this.app.workspace.getRightLeaf(false).setViewState({ type: VIEW_TYPE_FIGURE_NAV });
        this.app.workspace.revealLeaf(this.app.workspace.getLeavesOfType(VIEW_TYPE_FIGURE_NAV)[0]);
    }

    revealLeaf(type: string) { const leaves = this.app.workspace.getLeavesOfType(type); if(leaves.length) this.app.workspace.revealLeaf(leaves[0]); }

    async loadSettings() { this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData()); }

    async saveSettings(refresh?: RefreshScope) {
        document.body.toggleClass('pwc-tooltips', !!this.settings.showCitekeyTooltips);
        if (!this.settings.showCitekeyTooltips) this.tooltipManager?.hideTooltip();
        this.view?.contentEl.toggleClass('collapsed-links', !!this.settings.hideLinks);
        if (refresh) {
            // 合并接连发生的设置变更，保留范围最大的刷新请求。
            if (!this.pendingRefresh || refresh === 'source' || this.pendingRefresh === 'citations') {
                this.pendingRefresh = refresh;
            }
            this.emitSettingsUpdate();
        }
        await this.saveData(this.settings);
    }

    async saveFigureSettings(refreshLabels = false) {
        this.applyCssStyles();
        if (refreshLabels) {
            this.app.workspace.iterateAllLeaves(({ view }) => {
                if (view instanceof MarkdownView) {
                    const cm = (view.editor as { cm?: EditorView })?.cm;
                    cm?.dispatch({ effects: refreshFigureLabels.of() });
                    if (view.getMode() === 'preview') view.previewMode.rerender(true);
                } else if (view instanceof FigureNavigatorView) {
                    view.updateView(true);
                }
            });
        }
        await this.saveData(this.settings);
    }

    // 将设置应用到 CSS 变量
    applyCssStyles() {
        const root = document.body; const s = this.settings;

        // 1. Figure Styles
        root.style.setProperty('--pandoc-def-color', s.defColor);
        root.style.setProperty('--pandoc-def-weight', s.defBold ? 'bold' : 'normal');
        root.style.setProperty('--pandoc-def-align', s.defCenter ? 'center' : 'left');
        root.style.setProperty('--pandoc-def-offset', `${s.defVerticalOffset}px`);
        root.style.setProperty('--pandoc-img-top-offset', `${s.imageTopOffset}px`);
        root.style.setProperty('--pandoc-ref-color', s.refColor);
        root.style.setProperty('--pandoc-ref-weight', s.refBold ? 'bold' : 'normal');

        // 2. Table Styles
        root.style.setProperty('--pandoc-tbl-top-offset', `${s.tableTopOffset}px`);
        root.style.setProperty('--pandoc-tbl-caption-offset', `${s.tableCaptionOffset}px`);
        root.style.setProperty('--pandoc-tbl-def-color', s.tableDefColor);
        root.style.setProperty('--pandoc-tbl-def-weight', s.tableDefBold ? 'bold' : 'normal');
        root.style.setProperty('--pandoc-tbl-ref-color', s.tableRefColor);
        root.style.setProperty('--pandoc-tbl-ref-weight', s.tableRefBold ? 'bold' : 'normal');

        // 3. Error Styles
        root.style.setProperty('--pandoc-error-color', s.errorColor);
    }

    private emitSettingsUpdate = debounce(async () => {
        await this.initPromise.promise;
        await this.bibManager.initPromise.promise;
        const scope = this.pendingRefresh;
        if (!scope || this.unloaded) return;
        this.pendingRefresh = undefined;
        try {
            if (scope !== 'citations') await this.bibManager.reinit(scope === 'source');
            await this.processReferences();
        } catch (error) {
            console.error(error);
            new Notice(t('Unable to refresh bibliography'));
        }
    }, 500, true);

    private currentNote() {
        const { workspace } = this.app;
        const active = workspace.getActiveViewOfType(MarkdownView);
        if (active?.file) return active.file;
        const file = workspace.getActiveFile();
        if (file && workspace.getLeavesOfType('markdown').some(
            ({ view }) => view instanceof MarkdownView && view.file === file
        )) return file;
        return null;
    }

    processReferences = async () => {
        if (this.unloaded) return;
        const request = ++this.referenceRequest;
        const file = this.currentNote();
        if (!file) {
            this.view?.setNoContentMessage();
            return;
        }
        const isCurrent = () => !this.unloaded && request === this.referenceRequest &&
            this.currentNote() === file;
        try {
            const scoped = getScopedSettings(file);
            const { settings } = this;
            if (!settings.pathToBibliography && !settings.pullFromZotero && !scoped?.bibliography) {
                this.bibManager.clearDocument(file);
                this.view?.setMessage(t('Please provide the path to your bibliography file.'));
                return;
            }
            const content = await this.app.vault.cachedRead(file);
            if (!isCurrent()) return;
            const bib = await this.bibManager.getReferenceList(file, content, scoped);
            if (!isCurrent() || !this.view) return;

            const cache = this.bibManager.fileCache.get(file);
            if (!bib && settings.pullFromZotero && !scoped?.bibliography &&
                cache?.unresolvedKeys.size && !cache.resolvedKeys.size &&
                !(await isZoteroRunning(settings.zoteroPort))) {
                if (isCurrent()) this.view?.setMessage(t('Cannot connect to Zotero'));
            } else if (isCurrent()) {
                this.view?.setViewContent(bib);
            }
        } catch (error) {
            if (!isCurrent()) return;
            this.bibManager.clearDocument(file);
            this.view?.setMessage(t('Unable to refresh bibliography'));
            console.error('Error processing references', error);
        }
    };
}

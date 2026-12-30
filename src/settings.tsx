import { Notice, PluginSettingTab, Setting, TextComponent } from 'obsidian';
import which from 'which';
import { t } from './lang/helpers';
import ReferenceList from './main';
import ReactDOM from 'react-dom';
import React from 'react';
import { SettingItem } from './settings/SettingItem';
import AsyncSelect from 'react-select/async';
import {
    NoOptionMessage,
    customSelectStyles,
    loadCSLLangOptions,
    loadCSLOptions,
} from './settings/select.helpers';
import { cslListRaw } from './bib/cslList';
import { ZoteroPullSetting } from './settings/ZoteroPullSetting';

export interface ReferenceListSettings {
    // === 原有文献设置 ===
    pathToPandoc: string;
    pathToBibliography?: string;
    cslStyleURL?: string;
    cslStylePath?: string;
    cslLang?: string;

    hideLinks?: boolean;
    renderCitations?: boolean;
    renderCitationsReadingMode?: boolean;
    renderLinkCitations?: boolean;

    showCitekeyTooltips?: boolean;
    tooltipDelay: number;
    enableCiteKeyCompletion?: boolean;

    pullFromZotero?: boolean;
    zoteroPort?: string;
    zoteroGroups: ZoteroGroup[];

    // === 图表设置 ===
    figurePrefix: string;
    tablePrefix: string;

    // 图片样式
    defColor: string;
    defBold: boolean;
    defCenter: boolean;
    defVerticalOffset: number;
    imageTopOffset: number;

    // 表格样式
    tableTopOffset: number;
    tableCaptionOffset: number;
    tableDefColor: string;
    tableDefBold: boolean;
    tableRefColor: string;
    tableRefBold: boolean;

    // 图片引用样式 (复用旧变量名以兼容)
    refColor: string;
    refBold: boolean;

    // 交互与校验
    enableClickToJump: boolean;
    enableAutoBrackets: boolean;
    enableIntegrityCheck: boolean;
    errorColor: string;
}

export interface ZoteroGroup {
    id: number;
    name: string;
    lastUpdate?: number;
}

export const DEFAULT_SETTINGS: ReferenceListSettings = {
    pathToPandoc: '',
    showCitekeyTooltips: true,
    tooltipDelay: 400,
    zoteroGroups: [],

    hideLinks: false,
    renderCitations: true,
    renderCitationsReadingMode: true,
    renderLinkCitations: true,

    figurePrefix: '图',
    tablePrefix: '表',

    // 图片默认
    defColor: '#1e88e5',
    defBold: true,
    defCenter: true,
    defVerticalOffset: -15,
    imageTopOffset: -25,
    refColor: '#1565c0',
    refBold: false,

    // 表格默认
    tableTopOffset: -10,
    tableCaptionOffset: 0,
    tableDefColor: '#ef6c00',
    tableDefBold: true,
    tableRefColor: '#ef6c00',
    tableRefBold: false,

    enableClickToJump: true,
    enableAutoBrackets: true,

    enableIntegrityCheck: true,
    errorColor: '#d32f2f',
};

export class ReferenceListSettingsTab extends PluginSettingTab {
    plugin: ReferenceList;
    private components: HTMLElement[] = [];
    // 状态变量：当前激活的 Tab，默认为 'bib' (文献)
    activeTab: 'bib' | 'fig' = 'bib';

    constructor(plugin: ReferenceList) {
        super(app, plugin);
        this.plugin = plugin;
    }

    hide(): void {
        for (const root of this.components) ReactDOM.unmountComponentAtNode(root);
        this.components = [];
    }

    display(): void {
        const { containerEl } = this;
        this.hide();
        containerEl.empty();

        // ============================================================
        // 0. TAB 导航栏 (Tab Navigation)
        // ============================================================
        const tabContainer = containerEl.createDiv('pwc-settings-tabs');
        tabContainer.style.display = 'flex';
        tabContainer.style.borderBottom = '1px solid var(--background-modifier-border)';
        tabContainer.style.marginBottom = '20px';
        tabContainer.style.paddingBottom = '10px';
        tabContainer.style.gap = '20px';

        const btnBib = tabContainer.createEl('button', { text: t('Bibliography') });
        const btnFig = tabContainer.createEl('button', { text: t('Figures & tables') });

        // 样式：激活状态高亮
        const activeStyle = 'background-color: var(--interactive-accent); color: var(--text-on-accent);';
        const inactiveStyle = 'background-color: transparent;';

        btnBib.setAttribute('style', this.activeTab === 'bib' ? activeStyle : inactiveStyle);
        btnFig.setAttribute('style', this.activeTab === 'fig' ? activeStyle : inactiveStyle);

        btnBib.onclick = () => { this.activeTab = 'bib'; this.display(); };
        btnFig.onclick = () => { this.activeTab = 'fig'; this.display(); };

        // ============================================================
        // 根据 activeTab 渲染不同内容
        // ============================================================
        if (this.activeTab === 'bib') {
            this.displayBibliographySettings(containerEl);
        } else {
            this.displayFigureTableSettings(containerEl);
        }
    }

    // ============================================================
    // TAB 1: 文献设置 (Bibliography Settings)
    // ============================================================
    displayBibliographySettings(containerEl: HTMLElement) {
        containerEl.createEl('h3', { text: t('Bibliography & citations') });

        new Setting(containerEl)
            .setName(t('Fallback path to Pandoc'))
            .setDesc(t('The absolute path to the Pandoc executable.'))
            .then((setting) => {
                let input: TextComponent;
                setting.addText((text) => {
                    input = text;
                    text.setValue(this.plugin.settings.pathToPandoc).onChange((value) => {
                        this.plugin.settings.pathToPandoc = value;
                        this.plugin.saveSettings('source');
                    });
                });
                setting.addExtraButton((b) => {
                    b.setIcon('magnifying-glass');
                    b.setTooltip(t('Attempt to find Pandoc automatically'));
                    b.onClick(async () => {
                        const path = await which('pandoc').catch(() => '');
                        if (!path) {
                            new Notice(t('Unable to find pandoc on your system. If it is installed, please manually enter a path.'));
                            return;
                        }
                        input.setValue(path);
                        this.plugin.settings.pathToPandoc = path;
                        await this.plugin.saveSettings('source');
                    });
                });
            });

        new Setting(containerEl)
            .setName(t('Path to bibliography file'))
            .setDesc(t('The absolute path to your desired bibliography file. This can be overridden on a per-file basis by setting "bibliography" in the file\'s frontmatter.'))
            .then((setting) => {
                let input: TextComponent;
                setting.addText((text) => {
                    input = text;
                    text.setValue(this.plugin.settings.pathToBibliography || '').onChange((value) => {
                        this.plugin.settings.pathToBibliography = value;
                        this.plugin.saveSettings('source');
                    });
                });
                setting.addExtraButton((b) => {
                    b.setIcon('folder');
                    b.onClick(() => {
                        const path = require('electron').remote.dialog.showOpenDialogSync({ properties: ['openFile'] });
                        if (path && path.length) {
                            input.setValue(path[0]);
                            this.plugin.settings.pathToBibliography = path[0];
                            this.plugin.saveSettings('source');
                        }
                    });
                });
            });

        const zoteroRoot = containerEl.createDiv('setting-item pwc-setting-item-wrapper');
        this.components.push(zoteroRoot);
        ReactDOM.render(<ZoteroPullSetting plugin={this.plugin} />, zoteroRoot);

        const defaultStyle = cslListRaw.find(item => item.value === this.plugin.settings.cslStyleURL);
        const styleRoot = containerEl.createDiv('pwc-setting-item setting-item');
        this.components.push(styleRoot);
        ReactDOM.render(
            <SettingItem name={t('Citation style')}>
                <AsyncSelect
                    noOptionsMessage={NoOptionMessage}
                    placeholder={t('Search...')}
                    cacheOptions
                    className="pwc-multiselect"
                    defaultValue={defaultStyle}
                    loadOptions={loadCSLOptions}
                    isClearable
                    onChange={(selection: any) => {
                        this.plugin.settings.cslStyleURL = selection?.value;
                        this.plugin.saveSettings('style');
                    }}
                    styles={customSelectStyles}
                />
            </SettingItem>,
            styleRoot
        );

        const toggle = (
            key: 'enableCiteKeyCompletion' | 'showCitekeyTooltips' | 'hideLinks' |
                'renderCitations' | 'renderCitationsReadingMode' | 'renderLinkCitations',
            name: string, description: string, refresh = false
        ) => new Setting(containerEl).setName(name).setDesc(description)
            .addToggle(control => control.setValue(!!this.plugin.settings[key]).onChange(value => {
                this.plugin.settings[key] = value;
                return this.plugin.saveSettings(refresh ? 'citations' : undefined);
            }));

        toggle('enableCiteKeyCompletion', t('Show citekey suggestions'),
            t('When enabled, an autocomplete dialog will display when typing citation keys.'));
        toggle('showCitekeyTooltips', t('Show citekey tooltips'),
            t('When enabled, hovering over citekeys will open a tooltip containing a formatted citation.'));
        new Setting(containerEl)
            .setName(t('Tooltip delay'))
            .setDesc(t('Set the amount of time (in milliseconds) to wait before displaying tooltips.'))
            .addSlider(slider => slider.setDynamicTooltip().setLimits(0, 5000, 100)
                .setValue(this.plugin.settings.tooltipDelay).onChange(value => {
                    this.plugin.settings.tooltipDelay = value;
                    return this.plugin.saveSettings();
                }));
        toggle('hideLinks', t('Hide links in references'), t('Replace links with link icons to save space.'));
        toggle('renderCitations', t('Render live preview inline citations'),
            t('Convert [@pandoc] citations to formatted inline citations in live preview mode.'), true);
        toggle('renderCitationsReadingMode', t('Render reading mode inline citations'),
            t('Convert [@pandoc] citations to formatted inline citations in reading mode.'), true);
        toggle('renderLinkCitations', t('Process citations in links'),
            t('Include [[@pandoc]] citations in the reference list and format them as inline citations in live preview mode.'), true);
    }

    displayFigureTableSettings(containerEl: HTMLElement) {
        const { settings } = this.plugin;
        const heading = (text: string) => containerEl.createEl('h3', { text });
        const setting = (name: string, description?: string) => {
            const item = new Setting(containerEl).setName(name);
            if (description) item.setDesc(description);
            return item;
        };
        const prefix = (key: 'figurePrefix' | 'tablePrefix', name: string) =>
            setting(name).addText(control => control.setPlaceholder(DEFAULT_SETTINGS[key])
                .setValue(settings[key]).onChange(value => {
                    settings[key] = value;
                    return this.plugin.saveFigureSettings(true);
                }));
        const color = (
            key: 'defColor' | 'tableDefColor' | 'refColor' | 'tableRefColor' | 'errorColor',
            name: string
        ) => setting(name).addColorPicker(control => control.setValue(settings[key]).onChange(value => {
            settings[key] = value;
            return this.plugin.saveFigureSettings();
        }));
        const toggle = (
            key: 'defBold' | 'defCenter' | 'tableDefBold' | 'refBold' | 'tableRefBold' |
                'enableClickToJump' | 'enableAutoBrackets' | 'enableIntegrityCheck',
            name: string, description?: string
        ) => setting(name, description).addToggle(control => control.setValue(settings[key]).onChange(value => {
            settings[key] = value;
            return this.plugin.saveFigureSettings(key === 'enableClickToJump' || key === 'enableIntegrityCheck');
        }));
        const offset = (
            key: 'defVerticalOffset' | 'imageTopOffset' | 'tableCaptionOffset' | 'tableTopOffset',
            name: string, min = -50, max = 0
        ) => setting(name).addSlider(control => control.setLimits(min, max, 1)
            .setValue(settings[key]).setDynamicTooltip().onChange(value => {
                settings[key] = value;
                return this.plugin.saveFigureSettings();
            }));

        heading(t('Numbering'));
        prefix('figurePrefix', t('Figure prefix'));
        prefix('tablePrefix', t('Table prefix'));

        heading(t('Figures'));
        color('defColor', t('Figure label color'));
        toggle('defBold', t('Bold figure labels'));
        toggle('defCenter', t('Center figure captions'));
        offset('defVerticalOffset', t('Space between image and caption (px)'), -50, 10);
        offset('imageTopOffset', t('Space above image (px)'), -100);

        heading(t('Tables'));
        color('tableDefColor', t('Table label color'));
        toggle('tableDefBold', t('Bold table labels'));
        offset('tableCaptionOffset', t('Space between table and caption (px)'));
        offset('tableTopOffset', t('Space above table (px)'));

        heading(t('Inline references'));
        color('refColor', t('Figure reference color'));
        toggle('refBold', t('Bold figure references'));
        color('tableRefColor', t('Table reference color'));
        toggle('tableRefBold', t('Bold table references'));

        heading(t('Interaction'));
        toggle('enableClickToJump', t('Jump to definition'),
            t('Click a reference to scroll to its figure or table.'));
        toggle('enableAutoBrackets', t('Add parentheses automatically'),
            t('Wrap completed references in parentheses, for example (@fig:id).'));

        heading(t('Validation'));
        toggle('enableIntegrityCheck', t('Check figure and table references'),
            t('Highlight missing, duplicate and unused definitions.'));
        color('errorColor', t('Warning color'));
    }
}

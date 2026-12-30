import React from 'react';
import type ReferenceList from '../main';
import { SettingItem } from './SettingItem';
import { t } from '../lang/helpers';
import { DEFAULT_ZOTERO_PORT, getZUserGroups } from '../bib/helpers';

export function ZoteroPullSetting({ plugin }: { plugin: ReferenceList }) {
  const [isEnabled, setIsEnabled] = React.useState(
    !!plugin.settings.pullFromZotero
  );
  const [possibleGroups, setPossibleGroups] = React.useState(
    plugin.settings.zoteroGroups
  );
  const [activeGroups, setActiveGroups] = React.useState(
    plugin.settings.zoteroGroups
  );
  const [connected, setConnected] = React.useState(false);
  const request = React.useRef(0);

  const pullUserGroups = React.useCallback(async () => {
    const current = ++request.current;
    try {
      const groups = await getZUserGroups(
        plugin.settings.zoteroPort ?? DEFAULT_ZOTERO_PORT
      );
      if (current !== request.current) return;
      if (!Array.isArray(groups) || !groups.length ||
          !groups.every((group) => group?.id != null && typeof group.name === 'string')) {
        setConnected(false);
        return;
      }
      const selected = plugin.settings.zoteroGroups;
      const valid = selected.filter((group) => groups.some(({ id }) => group.id === id));
      if (valid.length !== selected.length) {
        plugin.settings.zoteroGroups = valid;
        plugin.saveSettings('source');
      }
      setActiveGroups(valid);
      setPossibleGroups(groups);
      setConnected(true);
    } catch {
      if (current === request.current) setConnected(false);
    }
  }, [plugin]);

  React.useEffect(() => {
    pullUserGroups();
    return () => { request.current++; };
  }, [pullUserGroups]);

  return (
    <>
      <div className="pwc-setting-item setting-item">
        <SettingItem
          name={t('Pull bibliography from Zotero')}
          description={t(
            'When enabled, bibliography data will be pulled from Zotero rather than a bibliography file. The Better Bibtex plugin must be installed in Zotero.'
          )}
        >
          <div
            onClick={() => {
              plugin.settings.pullFromZotero = !isEnabled;
              setIsEnabled(!isEnabled);
              if (!isEnabled && connected && !activeGroups.length) {
                const myLibrary = possibleGroups.find((g) => g.id === 1);
                if (myLibrary) {
                  plugin.settings.zoteroGroups = [myLibrary];
                  setActiveGroups(plugin.settings.zoteroGroups);
                }
              }
              plugin.saveSettings('source');
            }}
            className={`checkbox-container${isEnabled ? ' is-enabled' : ''}`}
          />
        </SettingItem>
      </div>
      {connected ? null : (
        <div className="pwc-setting-item setting-item">
          <SettingItem
            name={t('Cannot connect to Zotero')}
            description={t('Start Zotero and try again.')}
          >
            <button onClick={pullUserGroups} className="mod-cta">
              {t('Retry')}
            </button>
          </SettingItem>
        </div>
      )}
      {!isEnabled ? null : (
        <>
          <div className="pwc-setting-item setting-item">
            <SettingItem
              name={t('Zotero port')}
              description={t(
                "Use 24119 for Juris-M or specify a custom port if you have changed Zotero's default."
              )}
            >
              <input
                onChange={(e) => {
                  request.current++;
                  setConnected(false);
                  plugin.settings.zoteroPort = e.target.value;
                  plugin.saveSettings('source');
                }}
                onBlur={pullUserGroups}
                type="text"
                spellCheck={false}
                defaultValue={plugin.settings.zoteroPort ?? DEFAULT_ZOTERO_PORT}
              />
            </SettingItem>
          </div>
          <div className="setting-item pwc-setting-item-wrapper">
            <SettingItem name={t('Libraries to include in bibliography')} />
            {possibleGroups.map((g) => {
              const isEnabled = activeGroups.some((g2) => g2.id === g.id);
              return (
                <div key={g.id} className="pwc-group-toggle">
                  <SettingItem description={g.name}>
                    <div
                      onClick={() => {
                        const next = isEnabled
                          ? activeGroups.filter((group) => group.id !== g.id)
                          : [...activeGroups, g];
                        plugin.settings.zoteroGroups = next;
                        setActiveGroups(next);
                        plugin.saveSettings('source');
                      }}
                      className={`checkbox-container${
                        isEnabled ? ' is-enabled' : ''
                      }`}
                    />
                  </SettingItem>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

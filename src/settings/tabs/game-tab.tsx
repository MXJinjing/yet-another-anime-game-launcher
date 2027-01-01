import { Divider, VStack } from "@hope-ui/solid";
import { JSXElement, Show } from "solid-js";
import { Locale } from "../../locale";
import type { Storage } from "@runtime/storage";
import { CopyLogsControl } from "../controls/general/copy-logs";
import { SophonPredownloadDirectory } from "../controls/game/sophon-predownload-directory";
import { SettingsTabPanel } from "./settings-tab-panel";

export function GameTab(props: {
  locale: Locale;
  gameProxyEnabled: () => boolean;
  GameInstallDirConfig: () => JSXElement;
  sophonPredownloadStorage?: Storage;
  gameInstallDir?: () => string;
  gameLogStorage?: Storage;
  sandboxLogsSupported?: boolean;
  ProxyEnabledConfig: () => JSXElement;
  ProxyHostConfig: () => JSXElement;
  MetalHUDConfig: () => JSXElement;
  ExitOnWindowCloseConfig: () => JSXElement;
}) {
  return (
    <SettingsTabPanel>
      <>
        <props.GameInstallDirConfig />
        <Divider />
        <Show when={props.sophonPredownloadStorage}>
          {storage => (
            <>
              <SophonPredownloadDirectory
                locale={props.locale}
                storage={storage()}
              />
              <Divider />
            </>
          )}
        </Show>
        <VStack spacing={0} w="100%" alignItems="stretch">
          <props.ProxyEnabledConfig />
          <Show when={props.gameProxyEnabled()}>
            <props.ProxyHostConfig />
          </Show>
        </VStack>
        <Divider />
        <props.MetalHUDConfig />
        <Divider />
        <props.ExitOnWindowCloseConfig />
        <Divider />
        <CopyLogsControl
          locale={props.locale}
          scope="game"
          gameDir={props.gameInstallDir}
          gameLogStorage={props.gameLogStorage}
          sandboxLogsSupported={props.sandboxLogsSupported}
        />
      </>
    </SettingsTabPanel>
  );
}

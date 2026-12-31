import { Button, FormControl, FormLabel, HStack, Text } from "@hope-ui/solid";
import { createSignal, Show } from "solid-js";
import type { Locale } from "@locale";
import { humanFileSize } from "@runtime/format";
import { getStreams } from "../../../download/stream-scheduler";
import {
  inspectStagingLeftovers,
  removeStagingLeftovers,
} from "@services/download-staging-cleanup";

function hasActiveDownloads(): boolean {
  return getStreams().some(
    stream =>
      !["completed", "error", "cancelled"].includes(String(stream.status))
  );
}

export function StagingCleanupControl(props: {
  locale: Locale;
  gameDirectories: () => readonly string[];
  isBusy: () => boolean;
}) {
  const { locale } = props;
  const [working, setWorking] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const [failed, setFailed] = createSignal(false);

  const blocked = () => props.isBusy() || hasActiveDownloads();

  async function run() {
    if (working()) return;
    if (blocked()) {
      setFailed(true);
      setMessage(locale.get("SETTING_STAGING_CLEAN_BUSY"));
      return;
    }
    setWorking(true);
    setFailed(false);
    setMessage("");
    try {
      const scan = await inspectStagingLeftovers(props.gameDirectories());
      if (scan.items.length === 0) {
        setMessage(locale.get("SETTING_STAGING_CLEAN_EMPTY"));
        return;
      }
      const confirmed = await locale.prompt(
        "SETTING_STAGING_CLEAN_LABEL",
        "SETTING_STAGING_CLEAN_CONFIRM",
        [humanFileSize(scan.totalBytes, false, 2), String(scan.items.length)]
      );
      if (!confirmed) return;
      const result = await removeStagingLeftovers({
        paths: scan.items.map(item => item.path),
        gameDirectories: props.gameDirectories(),
        isBusy: blocked,
      });
      setMessage(
        locale.format("SETTING_STAGING_CLEAN_SUCCESS", [
          humanFileSize(result.totalBytes, false, 2),
        ])
      );
    } catch (cause) {
      const isBusyError = cause instanceof Error && cause.message === "Busy";
      setFailed(true);
      setMessage(
        isBusyError
          ? locale.get("SETTING_STAGING_CLEAN_BUSY")
          : locale.format("SETTING_STAGING_CLEAN_FAILED", [
              cause instanceof Error ? cause.message : String(cause),
            ])
      );
    } finally {
      setWorking(false);
    }
  }

  return (
    <FormControl w="100%">
      <FormLabel>{locale.get("SETTING_STAGING_CLEAN_LABEL")}</FormLabel>
      <Text size="xs" color="$neutral11">
        {locale.get("SETTING_STAGING_CLEAN_DESC")}
      </Text>
      <HStack mt="$2" spacing="$2" flexWrap="wrap">
        <Button
          size="xs"
          variant="ghost"
          disabled={working()}
          onClick={() => void run()}
        >
          {locale.get("SETTING_STAGING_CLEAN_BUTTON")}
        </Button>
      </HStack>
      <Show when={message()}>
        <Text
          mt="$1"
          size="xs"
          color={failed() ? "$danger10" : "$neutral11"}
          role="status"
          userSelect="text"
          style={{ "overflow-wrap": "anywhere" }}
        >
          {message()}
        </Text>
      </Show>
    </FormControl>
  );
}

import { Button, FormControl, FormLabel, HStack, Text } from "@hope-ui/solid";
import { createSignal, Show } from "solid-js";
import type { Locale } from "@locale";
import type { Storage } from "@runtime/storage";
import { copyLogsToClipboard, type LogCopyKind } from "@services/log-copy";

export function CopyLogsControl(props: {
  locale: Locale;
  /** Global settings keep only the launcher button; game settings pass "game". */
  scope?: "launcher" | "game";
  gameLogStorage?: Pick<Storage, "getKey">;
  gameDir?: () => string;
  sandboxLogsSupported?: boolean;
}) {
  const { locale } = props;
  const scope = () => props.scope ?? "launcher";
  const [working, setWorking] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const [failed, setFailed] = createSignal(false);

  async function run(kind: LogCopyKind) {
    if (working()) return;
    setWorking(true);
    setFailed(false);
    setMessage("");
    try {
      const result = await copyLogsToClipboard(kind, {
        gameLogStorage: props.gameLogStorage,
        sandboxGameDir: props.gameDir?.(),
      });
      if (result.status === "empty") {
        setMessage(locale.get("SETTING_COPY_LOGS_EMPTY"));
      } else {
        setMessage(
          locale.format("SETTING_COPY_LOGS_SUCCESS_DESC", [
            result.fileNames.join(", "),
          ])
        );
      }
    } catch (cause) {
      setFailed(true);
      setMessage(
        `${locale.get("SETTING_COPY_LOGS_FAILED")}: ${
          cause instanceof Error ? cause.message : String(cause)
        }`
      );
    } finally {
      setWorking(false);
    }
  }

  return (
    <FormControl w="100%">
      <FormLabel>{locale.get("SETTING_COPY_LOGS")}</FormLabel>
      <HStack mt="$2" spacing="$2" flexWrap="wrap">
        <Show when={scope() === "launcher"}>
          <Button
            size="xs"
            variant="ghost"
            disabled={working()}
            onClick={() => run("launcher")}
          >
            {locale.get("SETTING_COPY_LOGS_LAUNCHER")}
          </Button>
        </Show>
        <Show when={scope() === "game"}>
          <Button
            size="xs"
            variant="ghost"
            disabled={working()}
            onClick={() => run("game")}
          >
            {locale.get("SETTING_COPY_LOGS_GAME")}
          </Button>
          <Show when={props.sandboxLogsSupported}>
            <Button
              size="xs"
              variant="ghost"
              disabled={working()}
              onClick={() => run("sandbox")}
            >
              {locale.currentLanguage.startsWith("zh") ? "千星沙箱" : "Sandbox"}
            </Button>
          </Show>
        </Show>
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

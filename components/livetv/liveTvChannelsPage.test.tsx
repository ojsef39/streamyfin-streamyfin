import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { createStore, Provider as JotaiProvider } from "jotai";
import LiveTvChannelsPage from "@/app/(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists)/livetv/channels";
import { LIVE_TV_CHANNEL_PAGE_SIZE } from "@/constants/LiveTVGuide";
import { apiAtom } from "@/providers/JellyfinProvider";
import { makeApi } from "@/test-utils/jellyfinApi";
import { reachListEnd } from "@/test-utils/lists";

const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) =>
    jest.requireActual("react").useEffect(effect, [effect]),
  useSegments: () => [],
}));
jest.mock("@shopify/flash-list", () => ({
  FlashList: jest.requireActual("react-native").FlatList,
}));
jest.mock("@/hooks/useAppRouter", () => () => ({ push: mockPush }));
jest.mock("@/providers/JellyfinProvider", () =>
  jest
    .requireActual("@/test-utils/jellyfinProvider")
    .makeJellyfinAtomsModule(null, { Id: "user-1" }),
);
jest.mock("@/components/common/ItemImage", () => ({ ItemImage: () => null }));
jest.mock("@/components/common/TouchableItemRouter", () => ({
  itemRouter: jest.fn(),
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      [key, ...Object.values(values ?? {})].join(" "),
  }),
}));

const channelsPath = /\/LiveTv\/Channels\?/;
const programsPath = /\/LiveTv\/Programs$/;
const channel = (index: number): BaseItemDto => ({
  Id: `channel-${index}`,
  Name: `Channel ${index}`,
  Type: "LiveTvChannel",
});
const params = (url?: string) =>
  new URL(url ?? "", "https://jellyfin.example.com").searchParams;

function renderChannels(api: ReturnType<typeof makeApi>) {
  const store = createStore();
  store.set(apiAtom, api);
  return render(
    <JotaiProvider store={store}>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <LiveTvChannelsPage />
      </QueryClientProvider>
    </JotaiProvider>,
  );
}

function submit(search: string) {
  const input = screen.getByPlaceholderText("live_tv.search_channels");
  return fireEvent
    .changeText(input, search)
    .then(() => fireEvent(input, "submitEditing"));
}

describe("phone Live TV Channels", () => {
  beforeEach(() => mockPush.mockClear());

  test("loads another page when the user reaches the end of the lineup", async () => {
    const api = makeApi();
    api.mock.onGet(channelsPath).reply(({ url }) => {
      const start = Number(params(url).get("startIndex"));
      const limit = Number(params(url).get("limit"));
      return [
        200,
        {
          Items: Array.from({ length: limit }, (_, i) => channel(start + i)),
          TotalRecordCount: 501,
        },
      ];
    });
    api.mock.onPost(programsPath).reply(200, { Items: [] });
    await renderChannels(api);
    await screen.findByText("Channel 0");

    await reachListEnd();

    expect(
      api.mock.history.get.map(({ url }) => params(url).get("startIndex")),
    ).toEqual(["0", String(LIVE_TV_CHANNEL_PAGE_SIZE)]);
    expect(params(api.mock.history.get[0]?.url).get("limit")).toBe(
      String(LIVE_TV_CHANNEL_PAGE_SIZE),
    );
  });

  test("searches by name on the server and applies the favorites filter to the search", async () => {
    const api = makeApi();
    api.mock
      .onGet(channelsPath)
      .reply(200, { Items: [channel(0)], TotalRecordCount: 1 });
    api.mock.onGet(/\/Items\?/).reply(({ url }) => {
      const results =
        params(url).get("isFavorite") === "true"
          ? []
          : [{ ...channel(851), Name: "Regional Sports" }];
      return [200, { Items: results, TotalRecordCount: results.length }];
    });
    api.mock.onPost(programsPath).reply(200, { Items: [] });
    await renderChannels(api);
    await screen.findByText("Channel 0");

    await submit("Regional");

    await screen.findByText("Regional Sports");
    const searchParams = params(api.mock.history.get[1]?.url);
    expect(searchParams.get("searchTerm")).toBe("Regional");
    expect(searchParams.get("includeItemTypes")).toBe("LiveTvChannel");

    await fireEvent.press(
      screen.getByRole("button", { name: "live_tv.favorites_only" }),
    );

    await screen.findByText("live_tv.no_matching_channels");
    expect(params(api.mock.history.get[2]?.url).get("isFavorite")).toBe("true");
    expect(screen.queryByText("Regional Sports")).toBeNull();
  });

  test("finds a number past the initial page and plays it without a logo, name, or listings", async () => {
    const api = makeApi();
    const numberedChannel = {
      ...channel(851),
      Name: undefined,
      ChannelNumber: "851.4",
    };
    api.mock.onGet(channelsPath).reply(({ url }) => {
      if (params(url).has("limit")) {
        return [200, { Items: [channel(0)], TotalRecordCount: 501 }];
      }
      return [200, { Items: [numberedChannel], TotalRecordCount: 1 }];
    });
    api.mock.onPost(programsPath).reply(200, { Items: [] });
    await renderChannels(api);
    await screen.findByText("Channel 0");

    await submit("851.4");
    await screen.findByText("851.4");
    await fireEvent.press(
      screen.getByRole("button", { name: "live_tv.play_channel 851.4" }),
    );

    expect(mockPush).toHaveBeenCalledWith(
      expect.stringContaining("itemId=channel-851&"),
    );
  });

  test("renders the current and earliest future listing independently for each channel", async () => {
    const api = makeApi();
    const now = Date.now();
    const program = (Name: string, start: number, end: number) => ({
      Name,
      ChannelId: "channel-2",
      StartDate: new Date(now + start).toISOString(),
      EndDate: new Date(now + end).toISOString(),
    });
    api.mock.onGet(channelsPath).reply(200, {
      Items: [channel(1), channel(2)],
      TotalRecordCount: 2,
    });
    api.mock.onPost(programsPath).reply(200, {
      Items: [
        program("Later", 120_000, 240_000),
        program("News", -60_000, 60_000),
        program("Weather", 60_000, 120_000),
        program("Already ended", -180_000, -60_000),
      ],
    });
    await renderChannels(api);

    await screen.findByText("live_tv.now_program News");
    expect(screen.getByText("live_tv.next_program Weather")).toBeTruthy();
    expect(screen.getByText("live_tv.no_current_listing")).toBeTruthy();
    expect(JSON.parse(api.mock.history.post[0]?.data).ChannelIds).toEqual([
      "channel-1",
      "channel-2",
    ]);
  });
});

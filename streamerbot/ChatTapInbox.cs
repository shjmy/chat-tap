// Chat Tap inbox feeder for Streamer.bot ("Execute C# Code" sub-action).
//
// Formats the event that triggered the action as one Chat Tap inbox line (docs/inbox-format.md) and POSTs it to the
// BUSY Bar's storage API, into the Chat Tap app's in/ folder. The app reads and removes the file within ~2 s.
//
// Global variables (Streamer.bot, persisted or not):
//   chatTapBar    BUSY Bar address, default "10.0.4.20" (USB). For the emulator: "127.0.0.1:8640".
//   chatTapToken  Optional. The bar's HTTP API password, sent as X-API-Token (needed over Wi-Fi).
// Optional action argument (set with a "Set Argument" sub-action before this one):
//   chatTapKind   Force the kind: chat, cheer, sub, gift, raid, tip, follow, superchat, member, end.
//
// Attach it to the triggers you want (Twitch Cheer, Sub, Resub, Gift Sub, Gift Bomb, Raid, Follow, Chat Message,
// YouTube Super Chat, New Sponsor, Membership Milestone, Streamlabs Donation, StreamElements Tip, Ko-fi Donation,
// and Stream Offline for the end credits).

using System;
using System.Globalization;
using System.Net.Http;
using System.Text;

public class CPHInline
{
    private const string AppId = "io.github.shjmy.chattap";
    private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
    private static int sequence = 0;

    public bool Execute()
    {
        try
        {
            string line = BuildLine();
            if (line == null)
            {
                CPH.LogDebug("ChatTap: event not handled, nothing sent");
                return true;
            }
            Send(line + "\n");
        }
        catch (Exception e)
        {
            CPH.LogWarn("ChatTap: " + e.Message);
        }
        // Never stop the rest of the action because the bar is unplugged.
        return true;
    }

    // ---- event to line ----

    private string BuildLine()
    {
        string source = Arg("__source");
        string kind = Arg("chatTapKind").ToLowerInvariant();
        if (kind == "") kind = KindFromSource(source);
        if (kind == "") return null;

        string platform = PlatformFromSource(source);
        string id = First("msgId", "messageId", "id", "eventId");
        string login = First("userName", "user", "tipUsername", "donationFrom", "from");
        string display = First("user", "userName", "tipUsername", "donationFrom", "from");
        string text = First("message", "messageStripped", "rawInput", "tipMessage", "donationMessage");
        long amount = 0;
        string unit = "";

        switch (kind)
        {
            case "chat":
                break;
            case "cheer":
                amount = Long("bits");
                if (amount <= 0) return null;
                if (Bool("isAnonymous")) { login = "anonymous"; display = "Anonymous"; }
                break;
            case "sub":
                amount = Math.Max(1, Long("cumulative", "monthsSubscribed", "months"));
                unit = Plan(First("tier", "subTier", "plan"));
                break;
            case "gift":
                // A gift bomb also fires one Gift Sub per recipient: send the bomb only.
                if (source.IndexOf("GiftSub", StringComparison.OrdinalIgnoreCase) >= 0 && Bool("fromSubBomb", "fromGiftBomb"))
                    return null;
                amount = Math.Max(1, Long("gifts", "subBombCount", "amount"));
                unit = Plan(First("tier", "subTier", "plan"));
                if (Bool("anonymous", "isAnonymous")) { login = "ananonymousgifter"; display = "Anonymous"; }
                text = "";
                break;
            case "raid":
                amount = Long("viewers", "viewerCount");
                text = "";
                break;
            case "follow":
                text = "";
                break;
            case "tip":
            case "superchat":
                amount = Cents();
                unit = First("currencyCode", "currency", "tipCurrency", "donationCurrency").ToUpperInvariant();
                if (amount <= 0) return null;
                break;
            case "member":
                amount = Math.Max(1, Long("months", "monthsMember", "cumulative"));
                unit = First("levelName", "level", "tier");
                break;
            case "end":
                // The stream ended: Chat Tap rolls its end credits. No one to name.
                id = ""; login = ""; display = ""; text = "";
                break;
            default:
                return null;
        }

        if (kind == "superchat" || kind == "member") platform = "yt";
        return string.Join("|", new[]
        {
            "v1", kind, platform, Esc(id), Esc(login), Esc(display),
            amount.ToString(CultureInfo.InvariantCulture), Esc(unit), Esc(text)
        });
    }

    private static string KindFromSource(string source)
    {
        string s = source.ToLowerInvariant();
        if (s.Contains("streamoffline") || s.Contains("broadcastended") || s.Contains("streamended")) return "end";
        if (s.Contains("superchat") || s.Contains("supersticker")) return "superchat";
        if (s.Contains("sponsor") || s.Contains("membership")) return "member";
        if (s.Contains("cheer")) return "cheer";
        if (s.Contains("giftbomb") || s.Contains("giftsub")) return "gift";
        if (s.Contains("resub") || s.EndsWith("sub") || s.Contains("subscription")) return "sub";
        if (s.Contains("raid")) return "raid";
        if (s.Contains("follow")) return "follow";
        if (s.Contains("donation") || s.Contains("tip") || s.Contains("kofi")) return "tip";
        if (s.Contains("chatmessage") || s.Contains("message")) return "chat";
        return "";
    }

    private static string PlatformFromSource(string source)
    {
        string s = source.ToLowerInvariant();
        if (s.Contains("streamoffline") || s.Contains("broadcastended") || s.Contains("streamended")) return "end";
        if (s.StartsWith("twitch")) return "tw";
        if (s.StartsWith("youtube")) return "yt";
        if (s.StartsWith("kick")) return "kick";
        if (s.StartsWith("tiktok") || s.StartsWith("tikfinity")) return "tt";
        return "other";
    }

    private static string Plan(string tier)
    {
        string t = tier.ToLowerInvariant().Replace(" ", "");
        if (t == "prime") return "prime";
        if (t == "2000" || t == "tier2" || t == "2") return "t2";
        if (t == "3000" || t == "tier3" || t == "3") return "t3";
        return "t1";
    }

    /// Money amount in minor units. Prefers YouTube's microAmount, then a decimal amount field.
    private long Cents()
    {
        long micro = Long("microAmount");
        if (micro > 0) return micro / 10000;
        string raw = First("amount", "tipAmount", "donationAmount");
        // Keep digits and the decimal point only ("$5.00" -> "5.00").
        var sb = new StringBuilder();
        foreach (char c in raw) if (char.IsDigit(c) || c == '.') sb.Append(c);
        decimal value;
        if (decimal.TryParse(sb.ToString(), NumberStyles.Number, CultureInfo.InvariantCulture, out value))
            return (long)Math.Round(value * 100m);
        return 0;
    }

    // ---- argument helpers: every read is guarded ----

    private string Arg(string name)
    {
        object value;
        if (args != null && args.TryGetValue(name, out value) && value != null)
            return Convert.ToString(value, CultureInfo.InvariantCulture) ?? "";
        return "";
    }

    private string First(params string[] names)
    {
        foreach (string name in names)
        {
            string v = Arg(name);
            if (v != "") return v;
        }
        return "";
    }

    private long Long(params string[] names)
    {
        foreach (string name in names)
        {
            long n;
            if (long.TryParse(Arg(name), NumberStyles.Integer, CultureInfo.InvariantCulture, out n)) return n;
        }
        return 0;
    }

    private bool Bool(params string[] names)
    {
        foreach (string name in names)
        {
            bool b;
            if (bool.TryParse(Arg(name), out b) && b) return true;
        }
        return false;
    }

    /// Inbox escapes: backslash, "|" as \p, newlines as \n and \r.
    private static string Esc(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        return s.Replace("\\", "\\\\").Replace("|", "\\p").Replace("\n", "\\n").Replace("\r", "\\r");
    }

    // ---- sending ----

    private void Send(string body)
    {
        string bar = CPH.GetGlobalVar<string>("chatTapBar", true);
        if (string.IsNullOrWhiteSpace(bar)) bar = "10.0.4.20";
        string token = CPH.GetGlobalVar<string>("chatTapToken", true) ?? "";

        long ms = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        int n = System.Threading.Interlocked.Increment(ref sequence) % 1000;
        string dir = "/ext/apps_data/js_apps/" + AppId + "/in";
        string file = dir + "/" + ms.ToString("D13", CultureInfo.InvariantCulture) + "_" + n.ToString("D3", CultureInfo.InvariantCulture) + ".txt";
        string baseUrl = "http://" + bar.Trim().TrimEnd('/') + "/api/storage/";

        var response = Post(baseUrl + "write?path=" + file, body, token);
        if (!response.IsSuccessStatusCode)
        {
            // The in/ folder may not exist yet: make it and try once more.
            Post(baseUrl + "mkdir?path=" + dir, null, token);
            response = Post(baseUrl + "write?path=" + file, body, token);
        }
        if (!response.IsSuccessStatusCode)
            CPH.LogWarn("ChatTap: bar answered " + (int)response.StatusCode + " for " + file);
    }

    private static HttpResponseMessage Post(string url, string body, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, url);
        var bytes = Encoding.UTF8.GetBytes(body ?? "");
        request.Content = new ByteArrayContent(bytes);
        request.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");
        if (!string.IsNullOrEmpty(token)) request.Headers.Add("X-API-Token", token);
        return Http.SendAsync(request).GetAwaiter().GetResult();
    }
}

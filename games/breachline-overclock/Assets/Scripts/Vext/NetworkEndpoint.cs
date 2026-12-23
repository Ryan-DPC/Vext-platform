using System.Globalization;

namespace Breachline.Vext
{
    /// <summary>Address and UDP port of a Breachline host or dedicated server.</summary>
    public readonly struct NetworkEndpoint
    {
        public const ushort DefaultPort = 7777;
        /// <summary>Lower ports are reserved by the system; the rooms API refuses them too.</summary>
        public const int MinPort = 1024;

        public readonly string Address;
        public readonly ushort Port;

        public NetworkEndpoint(string address, ushort port)
        {
            Address = address;
            Port = port;
        }

        public static bool TryParsePort(string text, out ushort port) =>
            ushort.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out port) && port >= MinPort;

        /// <summary>Port returned by the rooms API, or the default one when it is missing or out of range.</summary>
        public static ushort PortOrDefault(int port) =>
            port >= MinPort && port <= ushort.MaxValue ? (ushort)port : DefaultPort;

        /// <summary>Reads "address" or "address:port". A bare IPv6 address holds several colons and has no port.</summary>
        public static bool TryParse(string text, ushort defaultPort, out NetworkEndpoint endpoint)
        {
            endpoint = default;
            string clean = (text ?? string.Empty).Trim();
            if (clean.Length == 0) return false;
            int colon = clean.IndexOf(':');
            if (colon < 0 || colon != clean.LastIndexOf(':'))
            {
                endpoint = new NetworkEndpoint(clean, defaultPort);
                return true;
            }
            if (colon == 0 || !TryParsePort(clean.Substring(colon + 1), out ushort port)) return false;
            endpoint = new NetworkEndpoint(clean.Substring(0, colon), port);
            return true;
        }

        public override string ToString() => $"{Address}:{Port}";
    }
}

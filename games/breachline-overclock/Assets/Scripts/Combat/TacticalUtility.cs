using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Combat
{
    public enum UtilityKind { Smoke = 0, Flash = 1, Sensor = 2 }

    /// <summary>
    /// Utilitaires achetables : fumigène (coupe la vue), flash (aveugle ceux qui regardent, alliés compris),
    /// capteur (révèle les ennemis proches à toute l'équipe, à travers les murs).
    /// </summary>
    public static class UtilityCatalog
    {
        /// <summary>Index de boutique des utilitaires : ShopBase + UtilityKind.</summary>
        public const int ShopBase = 1000;
        public const int Count = 3;
        public static readonly string[] Names = { "Fumigène", "Flash", "Capteur" };
        public static readonly int[] Prices = { 300, 250, 400 };
        public static readonly string[] Keys = { "Q", "E", "F" };
        public static readonly string[] Descriptions = { "coupe la vue 12 s", "aveugle ceux qui regardent", "révèle les ennemis 10 s" };
        public static readonly float[] Range = { 10f, 9f, 6f };

        public const float SmokeRadius = 2.7f;
        public const float SmokeSeconds = 12f;
        public const float FlashRadius = 10f;
        public const float FlashMaxBlind = 2.6f;
        public const float SensorRadius = 7f;
        public const float SensorSeconds = 10f;
        public const float FlightSeconds = 0.55f;

        public static bool IsUtility(int shopIndex) => shopIndex >= ShopBase && shopIndex < ShopBase + Count;
        public static UtilityKind KindOf(int shopIndex) => (UtilityKind)(shopIndex - ShopBase);

        /// <summary>Compteurs (auto-test).</summary>
        public static int Thrown, SmokesPopped, FlashesPopped, SensorsPlaced, PlayersBlinded, SensorReveals;
    }

    /// <summary>Fumées actives : la vision (cône, détection) s'arrête à leur bord. Les balles passent.</summary>
    public static class SmokeField
    {
        private struct Smoke { public Vector2 C; public float R; public float Until; }
        private static readonly List<Smoke> Smokes = new List<Smoke>();
        /// <summary>Change quand une fumée apparaît / disparaît (le cône se recalcule).</summary>
        public static int Version { get; private set; }

        public static void Add(Vector2 center, float radius, float seconds)
        {
            Smokes.Add(new Smoke { C = center, R = radius, Until = Time.time + seconds });
            Version++;
        }

        public static void Clear() { Smokes.Clear(); Version++; }

        private static void Prune()
        {
            for (int i = Smokes.Count - 1; i >= 0; i--)
                if (Time.time >= Smokes[i].Until) { Smokes.RemoveAt(i); Version++; }
        }

        public static int ActiveCount { get { Prune(); return Smokes.Count; } }

        /// <summary>Distance au bord de la fumée la plus proche (auto-test).</summary>
        public static float NearestEdge(Vector2 p)
        {
            Prune();
            float best = float.MaxValue;
            foreach (var s in Smokes) best = Mathf.Min(best, (p - s.C).magnitude - s.R);
            return best;
        }

        /// <summary>Distance visible le long du rayon (dans la fumée : ~1 u autour de soi).</summary>
        public static float Clip(Vector2 origin, Vector2 dir, float dist)
        {
            if (Smokes.Count == 0) return dist;
            Prune();
            float best = dist;
            foreach (var s in Smokes)
            {
                Vector2 oc = origin - s.C;
                float c = oc.sqrMagnitude - s.R * s.R;
                if (c <= 0f) { best = Mathf.Min(best, 1.1f); continue; } // à l'intérieur
                float b = Vector2.Dot(oc, dir);
                if (b > 0f) continue;
                float disc = b * b - c;
                if (disc < 0f) continue;
                float t = -b - Mathf.Sqrt(disc);
                if (t >= 0f && t < best) best = t;
            }
            return best;
        }

        public static bool Blocks(Vector2 from, Vector2 to)
        {
            Vector2 d = to - from;
            float dist = d.magnitude;
            if (dist < 0.001f || Smokes.Count == 0) return false;
            return Clip(from, d / dist, dist) < dist - 0.01f;
        }
    }

    /// <summary>Effets visuels des utilitaires (créés sur chaque client).</summary>
    public class UtilityFx : MonoBehaviour
    {
        private static Sprite _disc;
        private static Sprite Disc
        {
            get
            {
                if (_disc != null) return _disc;
                const int n = 64;
                var tex = new Texture2D(n, n, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
                var px = new Color32[n * n];
                for (int y = 0; y < n; y++)
                    for (int x = 0; x < n; x++)
                    {
                        float d = new Vector2(x - n / 2f + 0.5f, y - n / 2f + 0.5f).magnitude / (n / 2f);
                        float a = Mathf.Clamp01((1f - d) * 3f);
                        px[y * n + x] = new Color32(255, 255, 255, (byte)(a * 255));
                    }
                tex.SetPixels32(px);
                tex.Apply();
                _disc = Sprite.Create(tex, new Rect(0, 0, n, n), new Vector2(0.5f, 0.5f), n / 2f); // rayon 1 u
                return _disc;
            }
        }

        private static readonly List<GameObject> Live = new List<GameObject>();

        /// <summary>Nouvelle manche : on efface fumées, capteurs et grenades en vol.</summary>
        public static void ClearAll()
        {
            foreach (var go in Live) if (go != null) Destroy(go);
            Live.Clear();
            SmokeField.Clear();
        }

        private SpriteRenderer _sr;
        private UtilityKind _kind;
        private float _t, _life;
        private Vector2 _from, _to;
        private bool _flying;
        private int _team;
        private readonly List<SpriteRenderer> _puffs = new List<SpriteRenderer>();

        private static SpriteRenderer MakeSprite(Transform parent, string name, Color c, float radius, int order)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = Disc;
            sr.color = c;
            sr.sortingOrder = order;
            go.transform.localScale = Vector3.one * radius;
            return sr;
        }

        /// <summary>Grenade lancée : vole jusqu'au point d'impact puis déclenche l'effet.</summary>
        public static void Throw(UtilityKind kind, Vector2 from, Vector2 to, int team)
        {
            if (kind == UtilityKind.Smoke) Breachline.Combat.UtilityFx.ScheduleSmoke(to);
            if (Application.isBatchMode && kind != UtilityKind.Smoke) return;
            var go = new GameObject($"Utility_{kind}");
            Live.Add(go);
            go.transform.position = from;
            var fx = go.AddComponent<UtilityFx>();
            fx._kind = kind;
            fx._from = from;
            fx._to = to;
            fx._team = team;
            fx._flying = true;
            fx._sr = MakeSprite(go.transform, "Body", kind == UtilityKind.Flash ? new Color(1f, 0.95f, 0.7f) : kind == UtilityKind.Smoke ? new Color(0.75f, 0.78f, 0.8f) : new Color(0.3f, 0.9f, 1f), 0.16f, 12);
            Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Dash, from, 0.35f);
        }

        // La fumée doit exister pour la logique (bots du serveur) même sans rendu : planifiée à part
        private static void ScheduleSmoke(Vector2 at)
        {
            var go = new GameObject("SmokeTimer");
            Live.Add(go);
            go.AddComponent<SmokeTimer>().At = at;
        }

        private class SmokeTimer : MonoBehaviour
        {
            public Vector2 At;
            private float _t;
            private void Update()
            {
                _t += Time.deltaTime;
                if (_t < UtilityCatalog.FlightSeconds) return;
                SmokeField.Add(At, UtilityCatalog.SmokeRadius, UtilityCatalog.SmokeSeconds);
                UtilityCatalog.SmokesPopped++;
                Destroy(gameObject);
            }
        }

        private void Update()
        {
            _t += Time.deltaTime;
            if (_flying)
            {
                float k = Mathf.Clamp01(_t / UtilityCatalog.FlightSeconds);
                Vector2 p = Vector2.Lerp(_from, _to, k);
                transform.position = p;
                _sr.transform.localScale = Vector3.one * (0.16f + Mathf.Sin(k * Mathf.PI) * 0.12f); // petit arc
                if (k >= 1f) Detonate();
                return;
            }
            float life01 = Mathf.Clamp01(_t / _life);
            switch (_kind)
            {
                case UtilityKind.Smoke:
                    float grow = Mathf.Clamp01(_t / 0.8f);
                    float fade = 1f - Mathf.Clamp01((_t - (_life - 1.5f)) / 1.5f);
                    for (int i = 0; i < _puffs.Count; i++)
                    {
                        var sr = _puffs[i];
                        float wob = Mathf.Sin(_t * 0.7f + i * 1.7f) * 0.06f;
                        float baseR = i == 0 ? UtilityCatalog.SmokeRadius * 1.08f : UtilityCatalog.SmokeRadius * 0.62f;
                        sr.transform.localScale = Vector3.one * baseR * (0.3f + 0.7f * grow) * (1f + wob);
                        var c = sr.color; c.a = (i == 0 ? 0.93f : 0.55f) * fade; sr.color = c;
                    }
                    break;
                case UtilityKind.Flash:
                    var fc = _sr.color; fc.a = 1f - life01; _sr.color = fc;
                    _sr.transform.localScale = Vector3.one * Mathf.Lerp(0.5f, 3.5f, life01);
                    break;
                case UtilityKind.Sensor:
                    // Impulsion toutes les 0,5 s
                    float pulse = (_t % 0.5f) / 0.5f;
                    if (_puffs.Count > 0)
                    {
                        _puffs[0].transform.localScale = Vector3.one * UtilityCatalog.SensorRadius * pulse;
                        var pc = _puffs[0].color; pc.a = 0.22f * (1f - pulse); _puffs[0].color = pc;
                    }
                    var bc = _sr.color; bc.a = 0.6f + 0.4f * Mathf.Sin(_t * 12f); _sr.color = bc;
                    break;
            }
            if (_t >= _life) Destroy(gameObject);
        }

        private void Detonate()
        {
            _flying = false;
            _t = 0f;
            transform.position = _to;
            switch (_kind)
            {
                case UtilityKind.Smoke:
                    _life = UtilityCatalog.SmokeSeconds;
                    _sr.enabled = false;
                    _puffs.Add(MakeSprite(transform, "Cloud", new Color(0.62f, 0.66f, 0.7f, 0f), UtilityCatalog.SmokeRadius, 30));
                    for (int i = 0; i < 5; i++)
                    {
                        var p = MakeSprite(transform, $"Puff{i}", new Color(0.72f, 0.75f, 0.79f, 0f), 1f, 31);
                        float a = i * Mathf.PI * 2f / 5f;
                        p.transform.localPosition = new Vector2(Mathf.Cos(a), Mathf.Sin(a)) * UtilityCatalog.SmokeRadius * 0.45f;
                        _puffs.Add(p);
                    }
                    Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Ricochet, _to, 0.6f);
                    break;
                case UtilityKind.Flash:
                    _life = 0.35f;
                    _sr.color = new Color(1f, 1f, 0.92f, 1f);
                    _sr.sortingOrder = 40;
                    Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.ShotHeavy, _to, 0.9f);
                    break;
                case UtilityKind.Sensor:
                    _life = UtilityCatalog.SensorSeconds;
                    Color tc = _team == 0 ? new Color(0.35f, 0.75f, 1f) : new Color(1f, 0.45f, 0.4f);
                    _sr.color = tc;
                    _sr.transform.localScale = Vector3.one * 0.22f;
                    _puffs.Add(MakeSprite(transform, "Pulse", new Color(tc.r, tc.g, tc.b, 0f), 1f, 11));
                    Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.CardPick, _to, 0.5f);
                    break;
            }
        }
    }
}

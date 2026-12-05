using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Player
{
    public enum NoiseKind { Footstep, Dash, Shot }

    /// <summary>
    /// Bruits du jeu (pas de course, dash, tirs). Chaque client les calcule localement à partir des positions
    /// synchronisées. Un bruit ennemi entendu mais pas vu laisse un repère dans le brouillard
    /// (information stratégique : marcher avec Maj = ne pas se faire repérer). Les bots s'en servent aussi.
    /// </summary>
    public static class NoiseSystem
    {
        private struct Noise
        {
            public Vector2 Pos;
            public int Team;
            public NoiseKind Kind;
            public float Time;
        }

        private static readonly List<Noise> Recent = new List<Noise>();

        /// <summary>Compteurs pour l'auto-test.</summary>
        public static int EmittedCount;
        public static int MarkerCount;

        public static float HearingRadius(NoiseKind kind) => kind == NoiseKind.Shot ? 30f : kind == NoiseKind.Dash ? 13f : 11f;

        public static void Emit(Vector2 pos, int team, NoiseKind kind)
        {
            EmittedCount++;
            Recent.Add(new Noise { Pos = pos, Team = team, Kind = kind, Time = UnityEngine.Time.time });
            if (Recent.Count > 64) Recent.RemoveAt(0);

            if (Application.isBatchMode) return;
            var local = NetworkPlayerController2D.Local;
            if (local == null || team == local.TeamId.Value || !local.IsAlive.Value) return;
            if ((pos - (Vector2)local.transform.position).magnitude > HearingRadius(kind)) return;
            // Pas ennemis audibles : on entend quelqu'un courir dans le coin
            if (kind == NoiseKind.Footstep) Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Footstep, pos, 0.5f);
            if (local.CanSee(pos)) return; // déjà visible : pas besoin de repère
            MarkerCount++;
            NoiseMarker.Spawn(pos, kind);
        }

        /// <summary>Dernier bruit ennemi audible depuis <paramref name="listener"/> dans les <paramref name="maxAge"/> dernières secondes.</summary>
        public static bool TryGetRecentEnemyNoise(int myTeam, Vector2 listener, float maxAge, out Vector2 position)
        {
            for (int i = Recent.Count - 1; i >= 0; i--)
            {
                var n = Recent[i];
                if (UnityEngine.Time.time - n.Time > maxAge) break;
                if (n.Team == myTeam) continue;
                if ((n.Pos - listener).magnitude > HearingRadius(n.Kind)) continue;
                position = n.Pos;
                return true;
            }
            position = default;
            return false;
        }
    }

    /// <summary>Repère de bruit : anneau qui s'élargit et s'efface, visible par-dessus le brouillard.</summary>
    public class NoiseMarker : MonoBehaviour
    {
        private static Sprite _ring;
        private SpriteRenderer _sr;
        private float _t;
        private float _life;
        private float _size;
        private Color _color;

        private static Sprite Ring
        {
            get
            {
                if (_ring != null) return _ring;
                const int n = 64;
                var tex = new Texture2D(n, n, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
                var px = new Color[n * n];
                for (int y = 0; y < n; y++)
                    for (int x = 0; x < n; x++)
                    {
                        float dx = (x + 0.5f) / n * 2f - 1f, dy = (y + 0.5f) / n * 2f - 1f;
                        float r = Mathf.Sqrt(dx * dx + dy * dy);
                        float a = Mathf.Clamp01(1f - Mathf.Abs(r - 0.8f) / 0.16f);
                        px[y * n + x] = new Color(1f, 1f, 1f, a);
                    }
                tex.SetPixels(px);
                tex.Apply();
                _ring = Sprite.Create(tex, new Rect(0, 0, n, n), new Vector2(0.5f, 0.5f), n);
                return _ring;
            }
        }

        public static void Spawn(Vector2 pos, NoiseKind kind)
        {
            var go = new GameObject("NoiseMarker");
            go.transform.position = new Vector3(pos.x, pos.y, 0f);
            var m = go.AddComponent<NoiseMarker>();
            m._sr = go.AddComponent<SpriteRenderer>();
            m._sr.sprite = Ring;
            m._sr.sortingOrder = 8;
            m._life = kind == NoiseKind.Shot ? 2.2f : 1.6f;
            m._size = kind == NoiseKind.Shot ? 3.6f : kind == NoiseKind.Dash ? 2.6f : 2.0f;
            m._color = kind == NoiseKind.Shot ? new Color(1f, 0.55f, 0.2f, 1f) : new Color(0.9f, 0.94f, 1f, 0.9f);
            m._sr.color = m._color;
            go.transform.localScale = Vector3.one * (m._size * 0.4f);
        }

        private void Update()
        {
            _t += Time.deltaTime;
            float k = Mathf.Clamp01(_t / _life);
            transform.localScale = Vector3.one * Mathf.Lerp(_size * 0.4f, _size, Mathf.Sqrt(k));
            var c = _color;
            c.a *= 1f - k;
            _sr.color = c;
            if (_t >= _life) Destroy(gameObject);
        }
    }
}

using UnityEngine;

namespace Breachline.Player
{
    /// <summary>
    /// Dernière position connue d'un ennemi sorti du champ de vision : silhouette translucide qui s'efface,
    /// dessinée par-dessus le brouillard. Information stratégique (où il était, où il regardait).
    /// </summary>
    public class LastSeenMarker : MonoBehaviour
    {
        private const float Life = 4f;
        private SpriteRenderer _sr;
        private Color _color;
        private float _t;

        /// <summary>Nombre de repères créés (auto-test).</summary>
        public static int Count;
        public static int Active;

        private static readonly System.Collections.Generic.Dictionary<int, LastSeenMarker> ByTarget =
            new System.Collections.Generic.Dictionary<int, LastSeenMarker>();
        private int _key;

        public static void Spawn(SpriteRenderer source, int team)
        {
            if (source == null || source.sprite == null) return;
            int key = source.GetInstanceID();
            if (ByTarget.TryGetValue(key, out var old) && old != null) Destroy(old.gameObject); // un seul repère par ennemi
            var go = new GameObject("LastSeen");
            go.transform.SetPositionAndRotation(source.transform.position, source.transform.rotation);
            go.transform.localScale = source.transform.lossyScale;
            var m = go.AddComponent<LastSeenMarker>();
            m._key = key;
            ByTarget[key] = m;
            m._sr = go.AddComponent<SpriteRenderer>();
            m._sr.sprite = source.sprite;
            m._sr.sortingOrder = 8;
            Color teamCol = team == 0 ? new Color(0.35f, 0.66f, 1f) : new Color(1f, 0.42f, 0.42f);
            m._color = new Color(teamCol.r, teamCol.g, teamCol.b, 0.45f);
            m._sr.color = m._color;
            Count++;
            Active++;

            // Point d'interrogation au-dessus : « il était ici »
            var label = new GameObject("Label");
            label.transform.SetParent(go.transform, false);
            label.transform.rotation = Quaternion.identity;
            label.transform.position = source.transform.position + new Vector3(0f, 0.95f, 0f);
            var tm = label.AddComponent<TextMesh>();
            var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            tm.font = font;
            tm.text = "?";
            tm.fontSize = 48;
            tm.characterSize = 0.11f;
            tm.anchor = TextAnchor.MiddleCenter;
            tm.fontStyle = FontStyle.Bold;
            tm.color = m._color;
            var mr = label.GetComponent<MeshRenderer>();
            mr.sharedMaterial = font.material;
            mr.sortingOrder = 8;
        }

        private void Update()
        {
            _t += Time.deltaTime;
            float a = 1f - Mathf.Clamp01(_t / Life);
            var c = _color;
            c.a *= a;
            _sr.color = c;
            var tm = GetComponentInChildren<TextMesh>();
            if (tm != null) tm.color = c;
            if (_t >= Life) Destroy(gameObject);
        }

        private void OnDestroy()
        {
            Active--;
            if (ByTarget.TryGetValue(_key, out var cur) && cur == this) ByTarget.Remove(_key);
        }
    }
}

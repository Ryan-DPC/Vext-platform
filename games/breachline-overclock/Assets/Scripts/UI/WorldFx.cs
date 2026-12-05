using UnityEngine;

namespace Breachline.UI
{
    /// <summary>Ressources partagées pour les effets dans le monde (sprite blanc, police intégrée).</summary>
    public static class WorldFx
    {
        private static Sprite _white;
        private static Font _font;

        /// <summary>Sprite blanc de 1 unité, pivot à gauche (pratique pour les barres qui se remplissent).</summary>
        public static Sprite WhiteSprite
        {
            get
            {
                if (_white == null)
                {
                    var tex = Texture2D.whiteTexture;
                    _white = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0f, 0.5f), tex.width);
                }
                return _white;
            }
        }

        public static Font Font
        {
            get
            {
                if (_font == null) _font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
                return _font;
            }
        }

        public static TextMesh CreateText(Transform parent, string name, int sortingOrder)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            var tm = go.AddComponent<TextMesh>();
            tm.font = Font;
            tm.fontSize = 48;
            tm.characterSize = 0.06f;
            tm.anchor = TextAnchor.MiddleCenter;
            tm.alignment = TextAlignment.Center;
            var mr = go.GetComponent<MeshRenderer>();
            mr.sharedMaterial = Font.material;
            mr.sortingOrder = sortingOrder;
            return tm;
        }
    }

    /// <summary>Nombre de dégâts flottant qui monte et s'efface.</summary>
    public class DamagePopup : MonoBehaviour
    {
        private TextMesh _text;
        private float _t;
        private const float Life = 0.75f;
        private Color _color;

        private static readonly System.Collections.Generic.Dictionary<int, DamagePopup> Recent =
            new System.Collections.Generic.Dictionary<int, DamagePopup>();
        private int _amount;
        private int _key;

        /// <summary>
        /// Affiche les dégâts subis par une cible. Les coups rapprochés (plombs d'un fusil à pompe)
        /// sur la même cible s'additionnent dans un seul nombre.
        /// </summary>
        public static void Spawn(int targetKey, Vector2 position, int amount, bool onLocalPlayer)
        {
            if (Recent.TryGetValue(targetKey, out var existing) && existing != null && existing._t < 0.2f)
            {
                existing._amount += amount;
                existing._text.text = $"-{existing._amount}";
                existing._text.characterSize = Mathf.Min(0.1f, 0.065f + existing._amount * 0.0002f);
                existing._t = 0f;
                return;
            }
            var go = new GameObject("DamagePopup");
            go.transform.position = new Vector3(position.x + Random.Range(-0.3f, 0.3f), position.y + 0.55f, 0f);
            var popup = go.AddComponent<DamagePopup>();
            popup._text = WorldFx.CreateText(go.transform, "Text", 10);
            popup._text.text = $"-{amount}";
            popup._text.characterSize = 0.065f;
            popup._color = onLocalPlayer ? new Color(1f, 0.35f, 0.3f) : new Color(1f, 0.86f, 0.4f);
            popup._text.color = popup._color;
            popup._text.fontStyle = FontStyle.Bold;
            popup._amount = amount;
            popup._key = targetKey;
            Recent[targetKey] = popup;
        }

        private void OnDestroy()
        {
            if (Recent.TryGetValue(_key, out var p) && p == this) Recent.Remove(_key);
        }

        private void Update()
        {
            _t += Time.deltaTime;
            transform.position += new Vector3(0f, 1.3f * Time.deltaTime, 0f);
            float k = Mathf.Clamp01(_t / Life);
            var c = _color;
            c.a = 1f - k * k;
            _text.color = c;
            if (_t >= Life) Destroy(gameObject);
        }
    }
}

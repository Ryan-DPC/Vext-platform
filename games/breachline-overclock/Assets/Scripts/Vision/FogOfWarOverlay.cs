using Breachline.Player;
using UnityEngine;

namespace Breachline.Vision
{
    /// <summary>
    /// Brouillard de guerre : un quad attaché à la caméra assombrit tout ce qui n'est pas dans la zone de vision
    /// du joueur local (le maillage de vision écrit dans le stencil, le brouillard ne se dessine que hors de cette zone).
    /// Actif uniquement quand un joueur local existe (pas dans le menu).
    /// </summary>
    [RequireComponent(typeof(Camera))]
    public class FogOfWarOverlay : MonoBehaviour
    {
        [SerializeField] private Material fogMaterial;
        [SerializeField] private int sortingOrder = 3;

        private Camera _cam;
        private MeshRenderer _renderer;
        private Transform _quad;

        private void Awake()
        {
            _cam = GetComponent<Camera>();
            if (fogMaterial == null)
            {
                Debug.LogWarning("[Fog] Matériau du brouillard manquant");
                enabled = false;
                return;
            }

            var go = new GameObject("FogOfWarQuad");
            _quad = go.transform;
            _quad.SetParent(transform, false);
            _quad.localPosition = new Vector3(0f, 0f, 5f);

            var mesh = new Mesh { name = "FogQuad" };
            mesh.vertices = new[] { new Vector3(-0.5f, -0.5f), new Vector3(0.5f, -0.5f), new Vector3(0.5f, 0.5f), new Vector3(-0.5f, 0.5f) };
            mesh.triangles = new[] { 0, 2, 1, 0, 3, 2 };
            mesh.RecalculateBounds();
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            _renderer = go.AddComponent<MeshRenderer>();
            _renderer.sharedMaterial = fogMaterial;
            _renderer.sortingOrder = sortingOrder;
            _renderer.enabled = false;
        }

        private void LateUpdate()
        {
            if (_renderer == null) return;
            bool active = NetworkPlayerController2D.Local != null;
            _renderer.enabled = active;
            if (!active) return;

            float h = _cam.orthographicSize * 2f + 2f;
            float w = h * Mathf.Max(0.1f, _cam.aspect) + 2f;
            _quad.localScale = new Vector3(w, h, 1f);
        }
    }
}

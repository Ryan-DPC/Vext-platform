using System.Collections.Generic;
using System.IO;
using Breachline.Combat;
using Breachline.Game;
using Breachline.Player;
using Breachline.UI;
using Breachline.Vision;
using Unity.Netcode;
using Unity.Netcode.Components;
using Unity.Netcode.Transports.UTP;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace Breachline.Editor
{
    public static class BreachlineSceneBuilder
    {
        private const int ObstacleLayer = 8;

        [MenuItem("Breachline/Build Scene & Prefabs")]
        public static void BuildAllAssetsAndScene()
        {
            EnsureDirectories();
            EnsureObstacleLayer();

            Sprite circleSprite = CreateOrLoadSprite("Assets/Textures/Circle.png", true);
            Sprite operatorSprite = CreateOrLoadOperatorSprite("Assets/Textures/Operator.png");
            Sprite squareSprite = CreateOrLoadSprite("Assets/Textures/Square.png", false);
            Sprite gridSprite = CreateOrLoadGridSprite("Assets/Textures/FloorGrid.png");
            Sprite wallSprite = CreateOrLoadPanelSprite("Assets/Textures/WallPanel.png",
                new Color(0.176f, 0.208f, 0.259f, 1f), new Color(0.282f, 0.333f, 0.412f, 1f), false);
            Sprite crateSprite = CreateOrLoadPanelSprite("Assets/Textures/CratePanel.png",
                new Color(0.216f, 0.259f, 0.322f, 1f), new Color(0.329f, 0.392f, 0.486f, 1f), true);
            Material fovMat = CreateVisionMaterial("Assets/Materials/VisionCone.mat");

            // Garde-fou : un sprite nul donne des objets invisibles en jeu
            var sprites = new (string name, Sprite sprite)[] {
                ("Circle", circleSprite), ("Operator", operatorSprite), ("Square", squareSprite),
                ("FloorGrid", gridSprite), ("WallPanel", wallSprite), ("CratePanel", crateSprite) };
            foreach (var (name, sprite) in sprites)
            {
                if (sprite == null) throw new System.InvalidOperationException($"[Breachline] Sprite {name} introuvable : génération annulée.");
            }

            GameObject projectilePrefab = CreateProjectilePrefab(circleSprite);
            GameObject playerPrefab = CreatePlayerPrefab(operatorSprite, projectilePrefab, fovMat);
            NetworkPrefabsList prefabsList = CreateNetworkPrefabsList(playerPrefab, projectilePrefab);

            CreateArenaScene(squareSprite, gridSprite, wallSprite, crateSprite, playerPrefab, prefabsList);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            Debug.Log("[Breachline] Scene & Prefabs generated successfully.");
        }

        private static void EnsureDirectories()
        {
            string[] dirs = { "Assets/Textures", "Assets/Materials", "Assets/Prefabs", "Assets/Scenes" };
            foreach (string d in dirs)
            {
                if (!Directory.Exists(d)) Directory.CreateDirectory(d);
            }
        }

        private static Sprite CreateOrLoadGridSprite(string path)
        {
            const int size = 128;
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
            Color bg = new Color(0.071f, 0.086f, 0.114f, 1f);
            Color majorLine = new Color(0.125f, 0.157f, 0.216f, 1f);
            Color minorLine = new Color(0.094f, 0.118f, 0.165f, 1f);

            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    if (x == 0 || y == 0) tex.SetPixel(x, y, majorLine);
                    else if (x == 64 || y == 64) tex.SetPixel(x, y, minorLine);
                    else tex.SetPixel(x, y, bg);
                }
            }
            tex.Apply();
            File.WriteAllBytes(path, tex.EncodeToPNG());
            Object.DestroyImmediate(tex);
            AssetDatabase.ImportAsset(path, ImportAssetOptions.ForceUpdate);

            var importer = (TextureImporter)AssetImporter.GetAtPath(path);
            importer.textureType = TextureImporterType.Sprite;
            importer.spriteImportMode = SpriteImportMode.Single; // « Multiple » sans découpe = aucun sprite chargé
            importer.spritePixelsPerUnit = 64f;
            importer.wrapMode = TextureWrapMode.Repeat;
            importer.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Sprite>(path);
        }

        private static Sprite CreateOrLoadPanelSprite(string path, Color fill, Color border, bool crossBrace)
        {
            const int size = 128;
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
            Color innerShadow = new Color(fill.r * 0.78f, fill.g * 0.78f, fill.b * 0.78f, 1f);

            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    bool isBorder = x < 4 || x >= size - 4 || y < 4 || y >= size - 4;
                    bool isBevel = !isBorder && (x < 7 || x >= size - 7 || y < 7 || y >= size - 7);
                    bool isBrace = crossBrace && !isBorder && (Mathf.Abs(x - y) <= 2 || Mathf.Abs((size - 1 - x) - y) <= 2);

                    if (isBorder) tex.SetPixel(x, y, border);
                    else if (isBevel || isBrace) tex.SetPixel(x, y, innerShadow);
                    else tex.SetPixel(x, y, fill);
                }
            }
            tex.Apply();
            File.WriteAllBytes(path, tex.EncodeToPNG());
            Object.DestroyImmediate(tex);
            AssetDatabase.ImportAsset(path, ImportAssetOptions.ForceUpdate);

            var importer = (TextureImporter)AssetImporter.GetAtPath(path);
            importer.textureType = TextureImporterType.Sprite;
            importer.spriteImportMode = SpriteImportMode.Single; // « Multiple » sans découpe = aucun sprite chargé
            importer.spritePixelsPerUnit = 128f;
            importer.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Sprite>(path);
        }

        private static void EnsureObstacleLayer()
        {
            var tagManager = new SerializedObject(AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/TagManager.asset")[0]);
            var layers = tagManager.FindProperty("layers");
            if (layers != null && layers.arraySize > ObstacleLayer)
            {
                var prop = layers.GetArrayElementAtIndex(ObstacleLayer);
                if (string.IsNullOrEmpty(prop.stringValue))
                {
                    prop.stringValue = "Obstacle";
                    tagManager.ApplyModifiedProperties();
                }
            }
        }

        private static Sprite CreateOrLoadSprite(string path, bool circle)
        {
            if (!File.Exists(path))
            {
                int size = 64;
                var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
                float half = size * 0.5f;
                for (int y = 0; y < size; y++)
                {
                    for (int x = 0; x < size; x++)
                    {
                        bool inside = !circle || Vector2.Distance(new Vector2(x, y), new Vector2(half - 0.5f, half - 0.5f)) <= half - 1f;
                        tex.SetPixel(x, y, inside ? Color.white : Color.clear);
                    }
                }
                tex.Apply();
                File.WriteAllBytes(path, tex.EncodeToPNG());
                Object.DestroyImmediate(tex);
                AssetDatabase.ImportAsset(path);

            }
            var importer = (TextureImporter)AssetImporter.GetAtPath(path);
            importer.textureType = TextureImporterType.Sprite;
            importer.spriteImportMode = SpriteImportMode.Single; // « Multiple » sans découpe = aucun sprite chargé
            importer.spritePixelsPerUnit = 64f;
            importer.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Sprite>(path);
        }

        private static Sprite CreateOrLoadOperatorSprite(string path)
        {
            const int size = 128;
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
            Color clear = Color.clear;
            Color darkBody = new Color(0.55f, 0.60f, 0.68f, 1f);
            Color armorTint = new Color(0.85f, 0.89f, 0.94f, 1f);
            Color helmet = Color.white;
            Color visor = new Color(0.12f, 0.16f, 0.22f, 1f);
            Color rifle = new Color(0.18f, 0.20f, 0.24f, 1f);

            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    float nx = (x - 64f) / 64f;
                    float ny = (y - 52f) / 64f; // shift center slightly down so rifle fits at top (+Y)

                    Color c = clear;

                    // 1. Tactical shoulders / chest rig (wide oval)
                    if ((nx * nx) / (0.62f * 0.62f) + (ny * ny) / (0.34f * 0.34f) <= 1f)
                    {
                        c = darkBody;
                        if ((nx * nx) / (0.50f * 0.50f) + (ny * ny) / (0.24f * 0.24f) <= 1f)
                            c = armorTint;
                    }

                    // 2. Rifle barrel extending forward (+Y) on right side
                    if (x >= 72 && x <= 82 && y >= 54 && y <= 118)
                    {
                        c = rifle;
                    }

                    // 3. Support arm reaching toward rifle
                    if (x >= 44 && x <= 74 && y >= 62 && y <= 74)
                    {
                        c = darkBody;
                    }

                    // 4. Helmet (centered circle)
                    float hx = (x - 64f) / 26f;
                    float hy = (y - 54f) / 26f;
                    if (hx * hx + hy * hy <= 1f)
                    {
                        c = helmet;
                        // Visor slit facing +Y
                        if (hy > 0.35f && hy < 0.72f && Mathf.Abs(hx) < 0.65f)
                            c = visor;
                    }

                    tex.SetPixel(x, y, c);
                }
            }

            // Contour sombre de 3 px : lisibilité du joueur sur le sol sombre
            var src = tex.GetPixels();
            var outlined = (Color[])src.Clone();
            Color outline = new Color(0.03f, 0.04f, 0.06f, 1f);
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    if (src[y * size + x].a > 0f) continue;
                    bool near = false;
                    for (int dy = -3; dy <= 3 && !near; dy++)
                        for (int dx = -3; dx <= 3 && !near; dx++)
                        {
                            int sx = x + dx, sy = y + dy;
                            if (sx >= 0 && sy >= 0 && sx < size && sy < size && dx * dx + dy * dy <= 9 && src[sy * size + sx].a > 0f) near = true;
                        }
                    if (near) outlined[y * size + x] = outline;
                }
            tex.SetPixels(outlined);
            tex.Apply();
            File.WriteAllBytes(path, tex.EncodeToPNG());
            Object.DestroyImmediate(tex);
            AssetDatabase.ImportAsset(path, ImportAssetOptions.ForceUpdate);

            var importer = (TextureImporter)AssetImporter.GetAtPath(path);
            importer.textureType = TextureImporterType.Sprite;
            importer.spriteImportMode = SpriteImportMode.Single; // « Multiple » sans découpe = aucun sprite chargé
            importer.spritePixelsPerUnit = 70f;
            importer.SaveAndReimport();

            return AssetDatabase.LoadAssetAtPath<Sprite>(path);
        }

        /// <summary>Matériau enregistré comme asset (un « new Material » dans un prefab est perdu au build → magenta).</summary>
        private static Material CreateOrLoadMaterial(string path, Color color)
        {
            var existing = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (existing != null) return existing;
            var mat = new Material(Shader.Find("Sprites/Default")) { color = color };
            AssetDatabase.CreateAsset(mat, path);
            return mat;
        }

        private static Material CreateVisionMaterial(string path)
        {
            return CreateOrUpdateShaderMaterial(path, "Breachline/VisionMask", new Color(0.75f, 0.88f, 1f, 0.045f));
        }

        /// <summary>Matériau asset dont le shader et la couleur sont réappliqués à chaque génération.</summary>
        private static Material CreateOrUpdateShaderMaterial(string path, string shaderName, Color color)
        {
            Shader shader = Shader.Find(shaderName);
            if (shader == null) throw new System.InvalidOperationException($"Shader introuvable : {shaderName}");
            var mat = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (mat == null)
            {
                mat = new Material(shader);
                AssetDatabase.CreateAsset(mat, path);
            }
            mat.shader = shader;
            mat.color = color;
            EditorUtility.SetDirty(mat);
            return mat;
        }

        private static GameObject CreateProjectilePrefab(Sprite circle)
        {
            var go = new GameObject("Projectile");
            go.transform.localScale = new Vector3(0.24f, 0.24f, 1f);

            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = circle;
            sr.color = new Color(1f, 0.85f, 0.45f, 1f);
            sr.sortingOrder = 5;

            var trail = go.AddComponent<TrailRenderer>();
            trail.time = 0.14f;
            trail.startWidth = 0.14f;
            trail.endWidth = 0.01f;
            trail.sharedMaterial = CreateOrLoadMaterial("Assets/Materials/BulletTrail.mat", Color.white);
            var grad = new Gradient();
            grad.SetKeys(
                new[] { new GradientColorKey(new Color(1f, 0.94f, 0.72f), 0f), new GradientColorKey(new Color(0.96f, 0.62f, 0.04f), 1f) },
                new[] { new GradientAlphaKey(0.9f, 0f), new GradientAlphaKey(0f, 1f) }
            );
            trail.colorGradient = grad;
            trail.sortingOrder = 4;

            var rb = go.AddComponent<Rigidbody2D>();
            rb.gravityScale = 0f;
            rb.collisionDetectionMode = CollisionDetectionMode2D.Continuous;

            var col = go.AddComponent<CircleCollider2D>();
            col.radius = 0.45f;

            go.AddComponent<NetworkObject>();
            go.AddComponent<NetworkProjectile2D>();

            var prefab = PrefabUtility.SaveAsPrefabAsset(go, "Assets/Prefabs/Projectile.prefab");
            Object.DestroyImmediate(go);
            return prefab;
        }

        private static GameObject CreatePlayerPrefab(Sprite circle, GameObject projectilePrefab, Material fovMat)
        {
            var go = new GameObject("Player");
            go.transform.localScale = new Vector3(0.85f, 0.85f, 1f);

            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = circle;
            sr.color = new Color(0.24f, 0.62f, 0.92f, 1f);
            sr.sortingOrder = 4;

            var rb = go.AddComponent<Rigidbody2D>();
            rb.gravityScale = 0f;
            rb.freezeRotation = true;

            var col = go.AddComponent<CircleCollider2D>();
            col.radius = 0.48f;

            go.AddComponent<NetworkObject>();
            // Le propriétaire déplace son joueur (sinon un client qui rejoint ne peut pas bouger)
            go.AddComponent<NetworkTransform>().AuthorityMode = NetworkTransform.AuthorityModes.Owner;

            var fovGo = new GameObject("FieldOfView");
            fovGo.transform.SetParent(go.transform, false);
            fovGo.AddComponent<MeshFilter>();
            var mr = fovGo.AddComponent<MeshRenderer>();
            mr.sharedMaterial = fovMat;
            mr.sortingOrder = 1;
            var fov = fovGo.AddComponent<FieldOfView2D>();

            var fovSO = new SerializedObject(fov);
            fovSO.FindProperty("obstacleMask").intValue = 1 << ObstacleLayer;
            fovSO.ApplyModifiedPropertiesWithoutUndo();

            var controller = go.AddComponent<NetworkPlayerController2D>();
            var ctrlSO = new SerializedObject(controller);
            ctrlSO.FindProperty("visionCone").objectReferenceValue = fov;
            ctrlSO.ApplyModifiedPropertiesWithoutUndo();

            var weapon = go.AddComponent<NetworkWeapon2D>();
            var weapSO = new SerializedObject(weapon);
            weapSO.FindProperty("projectilePrefab").objectReferenceValue = projectilePrefab.GetComponent<NetworkProjectile2D>();
            weapSO.ApplyModifiedPropertiesWithoutUndo();

            var prefab = PrefabUtility.SaveAsPrefabAsset(go, "Assets/Prefabs/Player.prefab");
            Object.DestroyImmediate(go);
            return prefab;
        }

        private static NetworkPrefabsList CreateNetworkPrefabsList(GameObject playerPrefab, GameObject projectilePrefab)
        {
            const string listPath = "Assets/Prefabs/NetworkPrefabsList.asset";
            var list = AssetDatabase.LoadAssetAtPath<NetworkPrefabsList>(listPath);
            if (list == null)
            {
                list = ScriptableObject.CreateInstance<NetworkPrefabsList>();
                AssetDatabase.CreateAsset(list, listPath);
            }

            // Régénération idempotente : on vide la liste avant de la remplir (sinon doublons de GlobalObjectIdHash)
            foreach (var existing in new List<NetworkPrefab>(list.PrefabList)) list.Remove(existing);
            list.Add(new NetworkPrefab { Prefab = playerPrefab });
            list.Add(new NetworkPrefab { Prefab = projectilePrefab });
            EditorUtility.SetDirty(list);
            return list;
        }

        private static void CreateArenaScene(Sprite square, Sprite gridSprite, Sprite wallSprite, Sprite crateSprite, GameObject playerPrefab, NetworkPrefabsList prefabsList)
        {
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            // Main Camera (follows local player across the 54x34 facility)
            var camGo = new GameObject("Main Camera");
            camGo.tag = "MainCamera";
            var cam = camGo.AddComponent<Camera>();
            cam.orthographic = true;
            cam.orthographicSize = 9.5f;
            cam.backgroundColor = new Color(0.035f, 0.04f, 0.055f, 1f);
            cam.clearFlags = CameraClearFlags.SolidColor;
            camGo.transform.position = new Vector3(0f, 0f, -10f);
            camGo.AddComponent<AudioListener>();
            camGo.AddComponent<CameraFollow2D>();
            // Brouillard de guerre (assombrit hors de la zone de vision du joueur local)
            var fog = camGo.AddComponent<Breachline.Vision.FogOfWarOverlay>();
            var fogSO = new SerializedObject(fog);
            fogSO.FindProperty("fogMaterial").objectReferenceValue =
                CreateOrUpdateShaderMaterial("Assets/Materials/FogOfWar.mat", "Breachline/FogOfWar", new Color(0.015f, 0.02f, 0.035f, 0.62f));
            fogSO.ApplyModifiedPropertiesWithoutUndo();

            // Tactical Blueprint Grid Floor (54 x 34)
            var floorGrid = new GameObject("Floor_Grid");
            var gridSr = floorGrid.AddComponent<SpriteRenderer>();
            gridSr.sprite = gridSprite;
            gridSr.drawMode = SpriteDrawMode.Tiled;
            gridSr.size = new Vector2(54f, 34f);
            gridSr.sortingOrder = -1;

            // Tactical Floor Zones (translucent so blueprint grid shows through)
            CreateFloorZone("Floor_MidPlaza", Vector2.zero, new Vector2(14f, 12f), new Color(0.11f, 0.14f, 0.19f, 0.55f), square);
            CreateFloorZone("Floor_SiteA_North", new Vector2(0f, 11.5f), new Vector2(20f, 8.5f), new Color(0.10f, 0.13f, 0.18f, 0.50f), square);
            CreateFloorZone("Floor_SiteB_South", new Vector2(0f, -11.5f), new Vector2(20f, 8.5f), new Color(0.10f, 0.13f, 0.18f, 0.50f), square);
            CreateFloorZone("Floor_BlueSpawn", new Vector2(-22.5f, 0f), new Vector2(8f, 18f), new Color(0.10f, 0.18f, 0.30f, 0.45f), square);
            CreateFloorZone("Floor_RedSpawn", new Vector2(22.5f, 0f), new Vector2(8f, 18f), new Color(0.28f, 0.10f, 0.13f, 0.45f), square);

            // Outer Perimeter (54 x 34)
            CreateWall("Wall_Top", new Vector2(0f, 17f), new Vector2(55f, 1f), wallSprite, square);
            CreateWall("Wall_Bottom", new Vector2(0f, -17f), new Vector2(55f, 1f), wallSprite, square);
            CreateWall("Wall_Left", new Vector2(-27f, 0f), new Vector2(1f, 35f), wallSprite, square);
            CreateWall("Wall_Right", new Vector2(27f, 0f), new Vector2(1f, 35f), wallSprite, square);

            // Spawn Exit Bulkheads (3 exit lanes per spawn: North, Mid, South)
            CreateWall("Bulkhead_BlueNorth", new Vector2(-17.5f, 6.5f), new Vector2(1.4f, 6.5f), wallSprite, square);
            CreateWall("Bulkhead_BlueSouth", new Vector2(-17.5f, -6.5f), new Vector2(1.4f, 6.5f), wallSprite, square);
            CreateWall("Bulkhead_RedNorth", new Vector2(17.5f, 6.5f), new Vector2(1.4f, 6.5f), wallSprite, square);
            CreateWall("Bulkhead_RedSouth", new Vector2(17.5f, -6.5f), new Vector2(1.4f, 6.5f), wallSprite, square);

            // Mid Plaza (central bunker + 4 corner pillars + North/South connector walls)
            CreateWall("Mid_BunkerCenter", new Vector2(0f, 0f), new Vector2(3.2f, 3.2f), wallSprite, square);
            CreateWall("Mid_PillarNW", new Vector2(-5.5f, 3.5f), new Vector2(1.6f, 1.6f), wallSprite, square);
            CreateWall("Mid_PillarNE", new Vector2(5.5f, 3.5f), new Vector2(1.6f, 1.6f), wallSprite, square);
            CreateWall("Mid_PillarSW", new Vector2(-5.5f, -3.5f), new Vector2(1.6f, 1.6f), wallSprite, square);
            CreateWall("Mid_PillarSE", new Vector2(5.5f, -3.5f), new Vector2(1.6f, 1.6f), wallSprite, square);

            CreateWall("Mid_DividerNW", new Vector2(-7.5f, 6.8f), new Vector2(5.5f, 1.0f), wallSprite, square);
            CreateWall("Mid_DividerNE", new Vector2(7.5f, 6.8f), new Vector2(5.5f, 1.0f), wallSprite, square);
            CreateWall("Mid_DividerSW", new Vector2(-7.5f, -6.8f), new Vector2(5.5f, 1.0f), wallSprite, square);
            CreateWall("Mid_DividerSE", new Vector2(7.5f, -6.8f), new Vector2(5.5f, 1.0f), wallSprite, square);

            // Site A (North Lab) - server racks & CQB cover
            CreateCrate("SiteA_RackCenter", new Vector2(0f, 12.2f), new Vector2(3.2f, 1.6f), crateSprite, square);
            CreateCrate("SiteA_CrateWest", new Vector2(-7.5f, 12.5f), new Vector2(2.0f, 2.0f), crateSprite, square);
            CreateCrate("SiteA_CrateEast", new Vector2(7.5f, 12.5f), new Vector2(2.0f, 2.0f), crateSprite, square);
            CreateCrate("SiteA_FlankWest", new Vector2(-13.5f, 11.8f), new Vector2(1.8f, 3.0f), crateSprite, square);
            CreateCrate("SiteA_FlankEast", new Vector2(13.5f, 11.8f), new Vector2(1.8f, 3.0f), crateSprite, square);

            // Site B (South Warehouse) - shipping containers & tight ambush corners
            CreateCrate("SiteB_ContainerCenter", new Vector2(0f, -12.2f), new Vector2(3.8f, 1.8f), crateSprite, square);
            CreateCrate("SiteB_CrateWest", new Vector2(-7.5f, -12.5f), new Vector2(2.0f, 2.0f), crateSprite, square);
            CreateCrate("SiteB_CrateEast", new Vector2(7.5f, -12.5f), new Vector2(2.0f, 2.0f), crateSprite, square);
            CreateCrate("SiteB_FlankWest", new Vector2(-13.5f, -11.8f), new Vector2(1.8f, 3.0f), crateSprite, square);
            CreateCrate("SiteB_FlankEast", new Vector2(13.5f, -11.8f), new Vector2(1.8f, 3.0f), crateSprite, square);

            // Sites de capture (équidistants des deux spawns)
            CreateControlZone("Site_A", "A", new Vector2(0f, 9.4f), 2.6f);
            CreateControlZone("Site_B", "B", new Vector2(0f, -9.4f), 2.6f);

            // Spawns
            // 5 places par équipe (jusqu'au 5v5), étagées dans la zone de spawn
            float[] spawnY = { 4.5f, -4.5f, 0f, 7.5f, -7.5f };
            float[] spawnX = { 23.0f, 23.0f, 21.5f, 21.5f, 21.5f };
            var t0 = new Transform[spawnY.Length];
            var t1 = new Transform[spawnY.Length];
            for (int i = 0; i < spawnY.Length; i++)
            {
                t0[i] = CreateSpawn($"Team0Spawn_{i}", new Vector2(-spawnX[i], spawnY[i]));
                t1[i] = CreateSpawn($"Team1Spawn_{i}", new Vector2(spawnX[i], spawnY[i]));
            }

            // NetworkManager
            var nmGo = new GameObject("NetworkManager");
            var nm = nmGo.AddComponent<NetworkManager>();
            var transport = nmGo.AddComponent<UnityTransport>();
            nm.NetworkConfig = new NetworkConfig
            {
                NetworkTransport = transport,
                PlayerPrefab = playerPrefab
            };
            nm.NetworkConfig.Prefabs.NetworkPrefabsLists.Add(prefabsList);

            // MatchManager
            var mmGo = new GameObject("MatchManager");
            mmGo.AddComponent<NetworkObject>();
            var mm = mmGo.AddComponent<MatchManager2v2>();
            var mmSO = new SerializedObject(mm);
            SetTransformArray(mmSO.FindProperty("team0Spawns"), t0);
            SetTransformArray(mmSO.FindProperty("team1Spawns"), t1);
            mmSO.ApplyModifiedPropertiesWithoutUndo();

            // UI
            var uiGo = new GameObject("BreachlineUI");
            uiGo.AddComponent<BreachlineHudAndDraftUI>();

            const string scenePath = "Assets/Scenes/Arena.unity";
            EditorSceneManager.SaveScene(scene, scenePath);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(scenePath, true) };
        }

        private static void CreateControlZone(string name, string label, Vector2 pos, float radius)
        {
            var go = new GameObject(name);
            go.transform.position = new Vector3(pos.x, pos.y, 0f);
            var zone = go.AddComponent<Breachline.Game.ControlZone>();
            var so = new SerializedObject(zone);
            so.FindProperty("label").stringValue = label;
            so.FindProperty("radius").floatValue = radius;
            so.ApplyModifiedPropertiesWithoutUndo();
        }

        private static void CreateWall(string name, Vector2 pos, Vector2 size, Sprite wallSprite, Sprite shadowSprite)
        {
            var go = new GameObject(name);
            go.layer = ObstacleLayer;
            go.transform.position = pos;
            go.transform.localScale = new Vector3(size.x, size.y, 1f);

            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = wallSprite;
            sr.sortingOrder = 2;

            go.AddComponent<BoxCollider2D>();
            AddShadow(pos, size, shadowSprite);
        }

        private static void CreateCrate(string name, Vector2 pos, Vector2 size, Sprite crateSprite, Sprite shadowSprite)
        {
            var go = new GameObject(name);
            go.layer = ObstacleLayer;
            go.transform.position = pos;
            go.transform.localScale = new Vector3(size.x, size.y, 1f);

            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = crateSprite;
            sr.sortingOrder = 2;

            go.AddComponent<BoxCollider2D>();
            AddShadow(pos, size, shadowSprite);
        }

        private static void AddShadow(Vector2 pos, Vector2 size, Sprite shadowSprite)
        {
            var sh = new GameObject("Shadow");
            sh.transform.position = new Vector3(pos.x + 0.18f, pos.y - 0.18f, 0f);
            sh.transform.localScale = new Vector3(size.x, size.y, 1f);
            var sr = sh.AddComponent<SpriteRenderer>();
            sr.sprite = shadowSprite;
            sr.color = new Color(0f, 0f, 0f, 0.42f);
            sr.sortingOrder = 1;
        }

        private static void CreateFloorZone(string name, Vector2 pos, Vector2 size, Color color, Sprite square)
        {
            var go = new GameObject(name);
            go.transform.position = pos;
            go.transform.localScale = new Vector3(size.x, size.y, 1f);

            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = square;
            sr.color = color;
            sr.sortingOrder = 0;
        }

        private static Transform CreateSpawn(string name, Vector2 pos)
        {
            var go = new GameObject(name);
            go.transform.position = pos;
            return go.transform;
        }

        private static void SetTransformArray(SerializedProperty prop, Transform[] transforms)
        {
            prop.arraySize = transforms.Length;
            for (int i = 0; i < transforms.Length; i++)
            {
                prop.GetArrayElementAtIndex(i).objectReferenceValue = transforms[i];
            }
        }

        public static void CaptureArenaPreview()
        {
            EditorSceneManager.OpenScene("Assets/Scenes/Arena.unity");
            var cam = Camera.main;
            if (cam == null) return;

            var playerPrefab = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Prefabs/Player.prefab");
            GameObject p0 = null;
            GameObject p1 = null;
            if (playerPrefab != null)
            {
                p0 = (GameObject)PrefabUtility.InstantiatePrefab(playerPrefab);
                p0.transform.position = new Vector3(-10f, 2.5f, 0f);
                p0.transform.rotation = Quaternion.Euler(0f, 0f, -90f);

                p1 = (GameObject)PrefabUtility.InstantiatePrefab(playerPrefab);
                p1.transform.position = new Vector3(10f, -2.5f, 0f);
                p1.transform.rotation = Quaternion.Euler(0f, 0f, 90f);
                var sr1 = p1.GetComponent<SpriteRenderer>();
                if (sr1 != null) sr1.color = new Color(1f, 0.35f, 0.45f, 1f);
            }

            int w = 1280;
            int h = 720;
            var rt = new RenderTexture(w, h, 24);
            cam.targetTexture = rt;
            cam.Render();

            RenderTexture.active = rt;
            var tex = new Texture2D(w, h, TextureFormat.RGB24, false);
            tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
            tex.Apply();

            cam.targetTexture = null;
            RenderTexture.active = null;
            Object.DestroyImmediate(rt);

            string outPath = @"C:\Users\ryand\.gemini\antigravity\brain\07fb2faf-f19f-4bd6-853c-7ae702a60304\arena_preview.png";
            File.WriteAllBytes(outPath, tex.EncodeToPNG());
            Object.DestroyImmediate(tex);

            if (p0 != null) Object.DestroyImmediate(p0);
            if (p1 != null) Object.DestroyImmediate(p1);
        }
    }
}

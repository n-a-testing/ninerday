"""Separate D4 deployment; leaves the D2 service intact."""
from pathlib import Path
import modal
ROOT = Path(__file__).resolve().parent
MODEL_DIR = "/opt/ninerday-minilm"
MODEL_URL = ("https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/"
             "resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41")
image = (modal.Image.debian_slim(python_version='3.12')
         .pip_install_from_requirements(str(ROOT/'requirements-lock.txt'))
         .pip_install_from_requirements(str(ROOT/'experiments/requirements.txt'))
         .apt_install("curl")
         .run_commands(
             f"mkdir -p {MODEL_DIR}",
             f"curl -fL --retry 3 '{MODEL_URL}/tokenizer.json' -o {MODEL_DIR}/tokenizer.json",
             f"curl -fL --retry 3 '{MODEL_URL}/onnx/model.onnx' -o {MODEL_DIR}/model.onnx",
             f"echo 'be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037  {MODEL_DIR}/tokenizer.json' | sha256sum -c -",
             f"echo '6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452  {MODEL_DIR}/model.onnx' | sha256sum -c -",
         )
         .env({'CATALOG_SOURCE': 'supabase', 'MINILM_MODEL_DIR': MODEL_DIR,
               'ALLOWED_ORIGINS': 'https://ninerday.vercel.app,https://charlotte-event-guide.vercel.app'})
         .add_local_file(ROOT/'catalog.py', '/root/catalog.py')
         .add_local_file(ROOT/'serve.py', '/root/serve.py')
         .add_local_file(ROOT/'pipeline_def.py', '/root/pipeline_def.py')
         .add_local_file(ROOT/'live_ranker.py', '/root/live_ranker.py')
         .add_local_file(ROOT/'experiments/hybrid_ranker.py', '/root/experiments/hybrid_ranker.py')
         .add_local_file(ROOT/'pipeline.joblib', '/root/pipeline.joblib'))
app = modal.App('charlotte-events-d4')

@app.function(image=image, secrets=[modal.Secret.from_name("charlotte-d5-catalog", required_keys=["SUPABASE_URL", "SUPABASE_SECRET_KEY"])], cpu=2, memory=1536, max_containers=2, timeout=120)
@modal.asgi_app()
def api():
    from serve import app as application
    return application

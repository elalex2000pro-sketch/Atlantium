"""Notebook grounding, real writes, audit and shared-access boundaries."""
import asyncio
import json
import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

import test_peer_classwork
from test_peer_classwork import setup
from app.api.v1.notebooks import _get_accessible
from app.db.session import get_db
from app.models.book import Book, BookSection
from app.models.notebook import NotebookSource
from app.models.user import User
from app.services import ai_gateway, notebook_ai


client = test_peer_classwork.client


def seed(c, owner):
    notebook = c.post('/api/v1/notebooks', headers=owner, json={'title':'Biología'}).json()
    async def insert():
        async for db in c.app.dependency_overrides[get_db]():
            book = Book(user_id=uuid.UUID(c.get('/api/v1/auth/me',headers=owner).json()['id']), title='Células', source_filename='celulas.pdf', status='ready', format='pdf', size_bytes=400)
            db.add(book); await db.flush()
            db.add(BookSection(book_id=book.id,section_index=0,title='Página 7',content='La mitocondria produce ATP mediante respiración celular.', page_start=7,page_end=7))
            source=NotebookSource(notebook_id=uuid.UUID(notebook['id']),book_id=book.id,added_by=book.user_id)
            db.add(source); await db.commit()
            return str(source.id)
    return '/api/v1/notebooks/'+notebook['id'], asyncio.run(insert())


def run_notebook_chat(client, headers, path, payload):
    """Prueba el servicio interno con el cuaderno y el usuario de la sesión de test."""
    user_id = uuid.UUID(client.get("/api/v1/auth/me", headers=headers).json()["id"])
    notebook_id = uuid.UUID(path.rsplit("/", 1)[-1])

    async def chat():
        async for db in client.app.dependency_overrides[get_db]():
            notebook = await _get_accessible(notebook_id, user_id, db)
            user = await db.get(User, user_id)
            return await notebook_ai.chat(db, notebook, user, notebook_ai.ChatRequest(**payload))

    return client.portal.call(chat)


def fake(monkeypatch, data):
    async def post(*args, **kwargs): return {'content':json.dumps(data)}
    monkeypatch.setattr(ai_gateway,'request_ai',post)


def test_own_notes_answer_and_studio_without_attached_sources(client, monkeypatch):
    c=client;a,_,x,_=setup(c)
    note=c.post('/api/v1/notebooks',headers=a,json={'title':'Mis apuntes','content':'La mitocondria produce ATP mediante respiración celular.'}).json()
    path='/api/v1/notebooks/'+note['id'];payload={'question':'¿Qué produce la mitocondria?','source_ids':[]}
    captured=[]
    async def post(db,user,source,operation,request,**kwargs):
        captured.append(request.messages)
        return {'content':json.dumps({'supported':True,'answer':'Produce ATP [1].'})}
    monkeypatch.setattr(ai_gateway,'request_ai',post)
    result = run_notebook_chat(c, a, path, payload)
    assert result['answer']=='Produce ATP [1].'
    assert result['citations'][0]['fragment']==note['content']
    assert captured and note['content'] in captured[0][0]['content']
    assert c.get(path+'/sources',headers=a).json()==[]
    assert c.get(path + '/messages', headers=x).status_code == 404
    with pytest.raises(HTTPException) as exc:
        run_notebook_chat(c, a, path, {**payload, 'source_ids': [str(uuid.uuid4())]})
    assert exc.value.status_code == 404
    for tool,args in [
        ('create_flashcards',{'cards':[{'front':'¿Qué produce?','back':'ATP [1]'}]}),
        ('create_quiz',{'title':'Repaso','questions':[{'question':'¿Producto?','options':['ATP','Oro'],'answer':0,'explanation':'ATP [1]'}]}),
        ('create_summary',{'title':'Energía','content':'La mitocondria produce ATP [1].'}),
    ]:
        fake(monkeypatch,{'actions':[{'tool':tool,'arguments':args}]})
        result=run_notebook_chat(c, a, path, {**payload, 'question': 'Crea ' + tool})
        assert result['actions'][0]['ok'],result
    assert c.get('/api/v1/flashcards',headers=a).json()
    assert c.get('/api/v1/quizzes',headers=a).json()
    assert '## Energía' in c.get(path,headers=a).json()['content']


def test_own_notes_missing_ai_explains_settings_and_makes_no_call(client,monkeypatch):
    from types import SimpleNamespace
    c=client;a,_,_,_=setup(c)
    note=c.post('/api/v1/notebooks',headers=a,json={'title':'Apuntes','content':'La mitocondria produce ATP.'}).json()
    monkeypatch.setattr(ai_gateway,'load_profile',AsyncMock(return_value=SimpleNamespace(provider="local", configured=False)))
    async def forbidden(*args):raise AssertionError('No debe llamar al proveedor sin configurar')
    monkeypatch.setattr(ai_gateway,'request_ai',forbidden)
    result=run_notebook_chat(c, a, '/api/v1/notebooks/' + note['id'], {'question': 'Crea tarjetas', 'source_ids': []})
    assert 'Ajustes' in result['answer'] and 'Chat y Studio' in result['answer']
    assert result['actions']==[] and c.get('/api/v1/flashcards',headers=a).json()==[]


def test_citations_abstention_and_permissions(client, monkeypatch):
    c=client; a,b,x,base=setup(c); path,source=seed(c,a)
    fake(monkeypatch,{'supported':True,'answer':'La mitocondria produce ATP [1].'})
    payload={'question':'¿Qué produce la mitocondria?','source_ids':[source]}
    citation = run_notebook_chat(c, a, path, payload)['citations'][0]
    assert citation['source_id']==source and citation['page']==7
    assert citation['fragment']=='La mitocondria produce ATP mediante respiración celular.'
    assert c.get(path + '/messages', headers=x).status_code == 404
    with pytest.raises(HTTPException) as exc:
        run_notebook_chat(c, a, path, {**payload, 'source_ids': [str(uuid.uuid4())]})
    assert exc.value.status_code == 404
    fake(monkeypatch,{'supported':False,'answer':'No está en las fuentes'})
    assert run_notebook_chat(c, a, path, payload)['answer']==notebook_ai.NO_ANSWER
    fake(monkeypatch,{'supported':True,'answer':'Inventado [99]'})
    assert run_notebook_chat(c, a, path, payload)['answer']==notebook_ai.NO_ANSWER
    fake(monkeypatch,{'supported':True,'answer':'He creado tarjetas [1]'})
    assert run_notebook_chat(c, a, path, payload)['answer']==notebook_ai.NO_ANSWER
    c.put(path+'/share',headers=a,json={'class_id':base.split('/')[-1],'permission':'read'})
    assert c.get(path + '/messages', headers=b).json() == []
    run_notebook_chat(c, b, path, payload)
    assert len(c.get(path+'/messages',headers=b).json())==2
    assert c.get(path+'/messages',headers=x).status_code==404
    assert run_notebook_chat(c, a, path, {**payload, 'source_ids': []})['answer']==notebook_ai.NO_ANSWER


def test_real_tools_fallback_dedup_and_honest_failure(client,monkeypatch):
    c=client;a,b,x,base=setup(c);path,source=seed(c,a)
    payload={'question':'Crea material sobre la mitocondria','source_ids':[source]}
    args={'cards':[{'front':'¿Qué produce la mitocondria?','back':'ATP [1]'}]}
    fake(monkeypatch,{'actions':[{'tool':'create_flashcards','arguments':args}]})
    r=run_notebook_chat(c, a, path, payload)
    assert r['actions'][0]['ok'] and r['actions'][0]['count']==1,r
    cards=c.get('/api/v1/flashcards',headers=a).json()
    assert any(f['id']==r['actions'][0]['ids'][0] for f in cards)
    again=run_notebook_chat(c, a, path, payload)
    assert again['actions'][0]['reused']
    assert again['state']['counts']['flashcards']==1
    fake(monkeypatch,{'actions':[{'tool':'create_quiz','arguments':{'title':'Células','questions':[{'question':'¿Producto?','options':['ATP','Oro'],'answer':0,'explanation':'ATP [1]'}]}}]})
    quiz=run_notebook_chat(c, a, path, payload)
    assert quiz['actions'][0]['ok'],quiz
    fake(monkeypatch,{'actions':[{'tool':'create_summary','arguments':{'title':'Energía','content':'Produce ATP [1]'}}]})
    assert run_notebook_chat(c, a, path, payload)['actions'][0]['ok']
    assert 'Produce ATP [1]' in c.get(path,headers=a).json()['content']
    c.put(path+'/share',headers=a,json={'class_id':base.split('/')[-1],'permission':'read'})
    failed=run_notebook_chat(c, b, path, payload)
    assert not failed['actions'][0]['ok'] and 'No se ha creado' in failed['answer']
    fake(monkeypatch,{'actions':[{'tool':'create_flashcards','arguments':{'cards':[{'front':'Inválida','back':'sin cita'}]}}]})
    bad=run_notebook_chat(c, a, path, payload)
    assert not bad['actions'][0]['ok'] and 'No se ha creado' in bad['answer']


def test_native_loop_and_failure(client,monkeypatch):
    c=client;a,_,_,_=setup(c);path,source=seed(c,a)
    calls=[]
    async def post(db,user,source,operation,request,**kwargs):
        calls.append(request.messages.copy())
        if len(calls)==1:
            return {'role':'assistant','content':'', 'tool_calls':[{'id':'call1','type':'function','function':{'name':'create_flashcards','arguments':json.dumps({'cards':[{'front':'ATP','back':'Respiración [1]'}]})}}]}
        return {'content':json.dumps({'supported':True,'answer':'He creado 50 tarjetas [1]'})}
    monkeypatch.setattr(ai_gateway,'request_ai',post)
    result=run_notebook_chat(c, a, path, {'question': 'Crea tarjetas', 'source_ids': [source]})
    assert result['actions'][0]['count']==1 and '50' not in result['answer']
    assert calls[1][-1]['role']=='tool'


def test_retrieval_visits_tail_and_budget():
    chunks=notebook_ai.fragments('Inicio neutro. '*10000+'xilófono singular',{'source_id':'s','title':'Libro','page':1})
    citations,context=notebook_ai.retrieve(chunks,'xilófono',1500)
    assert 'xilófono' in citations[0]['fragment'] and len(context)<=1500



def test_bulk_failure_rolls_back_all_cards(client, monkeypatch):
    c=client;a,_,_,_=setup(c);path,source=seed(c,a)
    fake(monkeypatch,{'actions':[{'tool':'create_flashcards','arguments':{'cards':[{'front':'ATP','back':'Respiración [1]'}, {'front':'Inválida','back':'Sin cita'}]}}]})
    r=run_notebook_chat(c, a, path, {'question': 'Crea tarjetas', 'source_ids': [source]})
    assert r['actions'][0]['ok'] is False
    assert c.get('/api/v1/flashcards',headers=a).json()==[]
    assert 'No se ha creado' in r['answer']


def test_notebook_preserves_tools_when_provider_rejects_request(monkeypatch):
    import httpx
    requests=[]
    def handle(request):
        body=json.loads(request.content); requests.append(body)
        return httpx.Response(400,json={'error':'tools unsupported'})
    original=httpx.AsyncClient
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs: original(transport=httpx.MockTransport(handle),**kwargs))
    profile=ai_gateway.AiProfile('local','https://example.invalid/v1','test','test','',0,5,True,1)
    payload=ai_gateway.ChatRequest([{'role':'user','content':'JSON'}],tools=notebook_ai.tool_schemas())
    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(ai_gateway.request_ai(None,None,'notas','texto',payload,profile=profile))
    assert len(requests)==1 and requests[0]['tools']==payload.tools

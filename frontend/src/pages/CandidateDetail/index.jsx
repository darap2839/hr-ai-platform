import {Profile} from '../../components/Presentation';
import CandidateWizard from '../../components/CandidateWizard';
import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, User, Mail, Phone, Calendar, Code, FileText, Edit2, Trash2 } from 'lucide-react';
import { hrApi } from '../../api/client';

export default function CandidateDetailPage() {
  const { id, vacancyId } = useParams();
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();
  const [candidate, setCandidate] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const loadCandidate = async () => {
      try {
        // Загружаем конкретного кандидата по ID
        const candidateData = await hrApi.getCandidate(parseInt(id));
        setCandidate(candidateData);
      } catch (err) {
        if (err.message.includes('404')) {
          setError('Кандидат не найден');
        } else {
          setError('Ошибка при загрузке кандидата: ' + err.message);
        }
      } finally {
        setLoading(false);
      }
    };
    loadCandidate();
  }, [id]);

  const handleDelete = async () => {
    if (!confirm('Вы уверены, что хотите удалить этого кандидата?')) return;
    try {
      await hrApi.deleteCandidate(parseInt(id));
      navigate('/candidates');
    } catch (err) {
      alert('Ошибка при удалении кандидата');
    }
  };

  const handleEdit = () => {
    setEditing(true);
  };

  if (loading) {
    return (
      <div className="page-container presentation">
        <div className="loading-state">Загрузка...</div>
      </div>
    );
  }

  if (error || !candidate) {
    return (
      <div className="page-container presentation">
        <div className="empty-state">
          <p>{error || 'Кандидат не найден'}</p>
          <button className="primary-button" aria-label="Назад" onClick={() => vacancyId ? navigate(-1) : navigate('/candidates')}>
            ← Вернуться к списку
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container presentation">
      {/* Header */}
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <button 
            className="icon-button" 
            aria-label="Назад" onClick={() => vacancyId ? navigate(-1) : navigate('/candidates')}
            style={{ width: '40px', height: '40px' }}
          >
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1>{candidate.full_name}</h1>
            <p style={{ color: '#64748b' }}>Профессиональный профиль</p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          <button className="secondary-button" onClick={handleEdit}>
            <Edit2 size={18} /> Редактировать
          </button>
          <button className="secondary-button danger" onClick={handleDelete}>
            <Trash2 size={18} /> Удалить
          </button>
        </div>
      </div>
      <Profile key={id} person={candidate} vacancyId={vacancyId}/>
      {editing && <CandidateWizard initialData={{...candidate, skills:(candidate.skills||[]).join(', ')}}
        onClose={()=>setEditing(false)} onSave={async fields=>{
          const skills=typeof fields.skills==='string'?fields.skills.split(',').map(s=>s.trim()).filter(Boolean):fields.skills;
          await hrApi.updateCandidate(id,{...fields,skills,experience_years:Number(fields.experience_years)||0});
          setCandidate(await hrApi.getCandidate(id));
          setEditing(false);
        }}/> }
    </div>
  );
}

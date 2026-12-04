import {
  NutritionPlan,
  WorkoutSplit,
  SupplementItem,
  AnthropometricData
} from '../types';
import {
  ATHLETE_INITIAL_PLANS,
  INITIAL_NUTRITION_PLAN,
  WORKOUT_SPLITS,
  SUPPLEMENT_PROTOCOLS
} from '../data/mockData';
import { syncService } from './syncService';

/**
 * Retorna o identificador único do escopo do usuário autenticado.
 * Garante que dados e check-ins fiquem isolados por usuário e por atleta.
 */
export function getUserScope(
  firebaseUid?: string | null,
  sessionType?: 'athlete' | 'prescriber' | null,
  prescriberId?: string | null,
  athleteId?: string | null
): string {
  if (firebaseUid && firebaseUid.trim()) {
    return `uid_${firebaseUid.trim()}`;
  }
  if (sessionType === 'prescriber' && prescriberId) {
    return `presc_${prescriberId}`;
  }
  if (sessionType === 'athlete' && athleteId) {
    return `ath_${athleteId}`;
  }
  return 'usr_default';
}

/**
 * Retorna a chave de armazenamento isolada por escopo de usuário e por atleta.
 */
export function getAthleteStorageKey(
  domain: 'nutrition' | 'workouts' | 'supplements' | 'checkins',
  userScope: string,
  athleteId: string
): string {
  return `lm_team_${domain}_${userScope}_${athleteId}`;
}

/**
 * Formata um valor de medida antropométrica.
 * Se a medida for nula, indefinida, NaN ou menor/igual a zero, retorna "Não informado".
 */
export function formatMeasurementValue(
  value: number | undefined | null,
  unit: string = 'cm'
): string {
  if (value === undefined || value === null || isNaN(value) || value <= 0) {
    return 'Não informado';
  }
  return `${value} ${unit}`.trim();
}

export interface BmiResult {
  bmi: string | null;
  bmiNumber: number | null;
  classification: string;
  isCalculated: boolean;
}

/**
 * Calcula o IMC sem inferir composição corporal (gordura ou massa magra).
 * Retorna "Não informado" se peso ou estatura estiverem ausentes.
 */
export function calculateBmi(
  weightKg?: number | null,
  heightCm?: number | null
): BmiResult {
  if (
    weightKg === undefined ||
    weightKg === null ||
    isNaN(weightKg) ||
    weightKg <= 0 ||
    heightCm === undefined ||
    heightCm === null ||
    isNaN(heightCm) ||
    heightCm <= 0
  ) {
    return {
      bmi: null,
      bmiNumber: null,
      classification: 'Não informado',
      isCalculated: false
    };
  }

  const heightM = heightCm / 100;
  const bmiNum = Number((weightKg / (heightM * heightM)).toFixed(1));

  // Classificação clínica padronizada pela OMS (relação peso/estatura apenas)
  let classification: string;
  if (bmiNum < 18.5) {
    classification = 'Baixo peso';
  } else if (bmiNum < 25.0) {
    classification = 'Eutrofia (Peso adequado)';
  } else if (bmiNum < 30.0) {
    classification = 'Sobrepeso';
  } else if (bmiNum < 35.0) {
    classification = 'Obesidade Grau I';
  } else if (bmiNum < 40.0) {
    classification = 'Obesidade Grau II';
  } else {
    classification = 'Obesidade Grau III';
  }

  return {
    bmi: bmiNum.toFixed(1),
    bmiNumber: bmiNum,
    classification,
    isCalculated: true
  };
}

/**
 * Calcula a variação (delta) entre duas medições temporais.
 * Se qualquer um dos valores estiver ausente ou inválido, NÃO calcula o indicador
 * e retorna "Não informado".
 */
export function calculateDelta(
  latest?: number | null,
  initial?: number | null,
  unit: string = ''
): string {
  if (
    latest === undefined ||
    latest === null ||
    isNaN(latest) ||
    latest <= 0 ||
    initial === undefined ||
    initial === null ||
    isNaN(initial) ||
    initial <= 0
  ) {
    return 'Não informado';
  }

  const diff = Number((latest - initial).toFixed(1));
  const sign = diff >= 0 ? '+' : '';
  return `${sign}${diff} ${unit}`.trim();
}

/**
 * Verifica se a avaliação antropométrica possui aprovação válida.
 * APROVADO SOMENTE SE HOUVER PROFISSIONAL E DATA DE VALIDAÇÃO REGISTRADOS.
 */
export function isEvaluationApproved(
  evaluation?: Partial<AnthropometricData> | null
): boolean {
  if (!evaluation) return false;

  const hasProfessional = Boolean(
    evaluation.validatedBy?.name && evaluation.validatedBy.name.trim().length > 0
  );

  const hasValidationDate = Boolean(
    evaluation.validatedAt && evaluation.validatedAt.trim().length > 0
  );

  return hasProfessional && hasValidationDate;
}

const IS_PRODUCTION =
  typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.PROD);

export class AthleteDataService {
  /**
   * Atualiza apenas o cache local isolado sem disparar mutação de escrita no Firestore.
   * Essencial para leituras remotas e check-ins otimistas de atletas (que são somente-leitura em prescrições).
   */
  public cacheNutritionPlanLocal(
    userScope: string,
    athleteId: string,
    plan: NutritionPlan
  ): void {
    const key = getAthleteStorageKey('nutrition', userScope, athleteId);
    try {
      localStorage.setItem(key, JSON.stringify(plan));
    } catch {}
  }

  public cacheWorkoutSplitsLocal(
    userScope: string,
    athleteId: string,
    splits: WorkoutSplit[]
  ): void {
    const key = getAthleteStorageKey('workouts', userScope, athleteId);
    try {
      localStorage.setItem(key, JSON.stringify(splits));
    } catch {}
  }

  public cacheSupplementsLocal(
    userScope: string,
    athleteId: string,
    supplements: SupplementItem[]
  ): void {
    const key = getAthleteStorageKey('supplements', userScope, athleteId);
    try {
      localStorage.setItem(key, JSON.stringify(supplements));
    } catch {}
  }

  /**
   * Carrega o plano nutricional do atleta isolado por escopo de usuário.
   * Prioriza a fonte autoritativa (Firestore) para garantir que prescrições atualizadas
   * cheguem ao atleta, utilizando o cache local como fallback offline.
   */
  public async loadNutritionPlan(
    userScope: string,
    athleteId: string
  ): Promise<NutritionPlan> {
    const key = getAthleteStorageKey('nutrition', userScope, athleteId);

    // 1. Prioriza dados autoritativos do Firestore (atualiza somente cache local, sem re-enfileirar escrita)
    try {
      const cloudPlan = await syncService.loadNutritionPlanFromFirestore(athleteId);
      if (cloudPlan && Array.isArray(cloudPlan.meals) && cloudPlan.meals.length > 0) {
        this.cacheNutritionPlanLocal(userScope, athleteId, cloudPlan);
        return cloudPlan;
      }
    } catch {}

    // 2. Fallback para cache local isolado (modo offline ou antes da sincronização)
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.meals) && parsed.meals.length > 0) {
          return parsed;
        }
      }
    } catch {}

    // 3. Fallback para semente demonstrativa APENAS fora de produção (dev/testes)
    if (!IS_PRODUCTION) {
      const athleteSeed = ATHLETE_INITIAL_PLANS[athleteId]?.nutritionPlan;
      if (athleteSeed) {
        const initial = JSON.parse(JSON.stringify(athleteSeed));
        this.cacheNutritionPlanLocal(userScope, athleteId, initial);
        return initial;
      }
    }

    return {
      dailyTargetCalories: 0,
      dailyTargetProteinG: 0,
      dailyTargetCarbsG: 0,
      dailyTargetFatG: 0,
      waterIntakeLiters: 0,
      meals: []
    };
  }

  /**
   * Salva o plano nutricional oficial (operação de prescrição) isolado por escopo e enfileira para Firestore.
   */
  public saveNutritionPlan(
    userScope: string,
    athleteId: string,
    plan: NutritionPlan
  ): void {
    this.cacheNutritionPlanLocal(userScope, athleteId, plan);

    syncService.enqueueMutation(
      'prescription_nutrition',
      athleteId,
      plan,
      athleteId,
      'UPDATE'
    );
  }

  /**
   * Carrega os treinos (splits) isolados por escopo de usuário e atleta (Firestore-first).
   */
  public async loadWorkoutSplits(
    userScope: string,
    athleteId: string
  ): Promise<WorkoutSplit[]> {
    const key = getAthleteStorageKey('workouts', userScope, athleteId);

    // 1. Prioriza Firestore sem re-enfileirar escrita
    try {
      const cloudSplits = await syncService.loadWorkoutSplitsFromFirestore(athleteId);
      if (cloudSplits && Array.isArray(cloudSplits) && cloudSplits.length > 0) {
        this.cacheWorkoutSplitsLocal(userScope, athleteId, cloudSplits);
        return cloudSplits;
      }
    } catch {}

    // 2. Fallback para cache local isolado
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {}

    // 3. Semente demonstrativa apenas em dev/testes
    if (!IS_PRODUCTION) {
      const athleteSeed = ATHLETE_INITIAL_PLANS[athleteId]?.workoutSplits;
      if (athleteSeed) {
        const initial = JSON.parse(JSON.stringify(athleteSeed));
        this.cacheWorkoutSplitsLocal(userScope, athleteId, initial);
        return initial;
      }
    }

    return [];
  }

  /**
   * Salva as divisões de treino oficiais (prescrição) e enfileira para Firestore.
   */
  public saveWorkoutSplits(
    userScope: string,
    athleteId: string,
    splits: WorkoutSplit[]
  ): void {
    this.cacheWorkoutSplitsLocal(userScope, athleteId, splits);

    syncService.enqueueMutation(
      'prescription_workout',
      athleteId,
      { splits, athleteId },
      athleteId,
      'UPDATE'
    );
  }

  /**
   * Carrega a prescrição de suplementos isolada por escopo de usuário e atleta (Firestore-first).
   */
  public async loadSupplements(
    userScope: string,
    athleteId: string
  ): Promise<SupplementItem[]> {
    const key = getAthleteStorageKey('supplements', userScope, athleteId);

    // 1. Prioriza Firestore sem re-enfileirar escrita
    try {
      const cloudSupplements = await syncService.loadSupplementsFromFirestore(athleteId);
      if (cloudSupplements && Array.isArray(cloudSupplements) && cloudSupplements.length > 0) {
        this.cacheSupplementsLocal(userScope, athleteId, cloudSupplements);
        return cloudSupplements;
      }
    } catch {}

    // 2. Fallback para cache local isolado
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {}

    // 3. Semente demonstrativa apenas em dev/testes
    if (!IS_PRODUCTION) {
      const athleteSeed = ATHLETE_INITIAL_PLANS[athleteId]?.supplements;
      if (athleteSeed) {
        const initial = JSON.parse(JSON.stringify(athleteSeed));
        this.cacheSupplementsLocal(userScope, athleteId, initial);
        return initial;
      }
    }

    return [];
  }

  /**
   * Salva os suplementos isolados por escopo de usuário e atleta no cache local e enfileira cada item
   * individualmente para `prescriptions/supplements/athletes/{athleteId}/items/{item.id}`.
   */
  public saveSupplements(
    userScope: string,
    athleteId: string,
    supplements: SupplementItem[]
  ): void {
    this.cacheSupplementsLocal(userScope, athleteId, supplements);

    for (const sup of supplements) {
      if (sup?.id) {
        syncService.enqueueMutation(
          'prescription_supplement',
          sup.id,
          sup,
          athleteId,
          'UPDATE'
        );
      }
    }
  }
}

export const athleteDataService = new AthleteDataService();

export function loadAthleteNutritionPlan(userScope: string, athleteId: string) {
  return athleteDataService.loadNutritionPlan(userScope, athleteId);
}
export function saveAthleteNutritionPlan(userScope: string, athleteId: string, plan: NutritionPlan) {
  return athleteDataService.saveNutritionPlan(userScope, athleteId, plan);
}
export function loadAthleteWorkoutSplits(userScope: string, athleteId: string) {
  return athleteDataService.loadWorkoutSplits(userScope, athleteId);
}
export function saveAthleteWorkoutSplits(userScope: string, athleteId: string, splits: WorkoutSplit[]) {
  return athleteDataService.saveWorkoutSplits(userScope, athleteId, splits);
}
export function loadAthleteSupplements(userScope: string, athleteId: string) {
  return athleteDataService.loadSupplements(userScope, athleteId);
}
export function saveAthleteSupplements(userScope: string, athleteId: string, supplements: SupplementItem[]) {
  return athleteDataService.saveSupplements(userScope, athleteId, supplements);
}
